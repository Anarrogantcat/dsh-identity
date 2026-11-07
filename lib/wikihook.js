/**
 * wiki 触发钩子：只在「说了游戏名 + 是问句」时去查一次。
 *
 * 不主动到处查——聊天里提到游戏名很常见，但多数不是问题。
 * 查回来的东西只存一次，给下一次拼上下文用，用完即弃（不是记忆）。
 */
import { siteByGameName, wikiAnswer } from './wiki.js'

const ASK = /[?？]|吗|怎么|咋|多少|哪个|哪里|几点|什么|是不是|能不能|要不要|强不强|值不值/
const cache = new Map()

/** 判断这句话值不值得查：返回 {site, query} 或 null */
export function detectWikiQuestion(text = '') {
  const t = String(text ?? '').trim()
  if (t.length < 4 || t.length > 120) return null
  if (!ASK.test(t)) return null
  const site = siteByGameName(t)
  if (!site) return null
  // 去掉游戏名和客套，剩下的当检索词
  const query = t
    .replace(/碧蓝航线|明日方舟|绝区零|棕色尘埃2|胜利女神|NIKKE|nikke|bd2|zzz|blhx/gi, ' ')
    .replace(/[?？!！。.,，、]/g, ' ')
    .replace(/请问|帮我|查一下|查查|知道|大佬|有人|这个|那个|一下|怎么|多少|是什么|什么/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (query.length < 2) return null
  return { site, query: query.slice(0, 40) }
}

/** 查一次并放进该 peer 的待用槽（同 peer 只留最新一条） */
export async function prefetchWiki(peerKey, text, opts = {}) {
  const hit = detectWikiQuestion(text)
  if (!hit) return null
  const ans = await wikiAnswer(hit.site, hit.query, { maxChars: 400, timeoutMs: 8000, ...opts })
  if (!ans) return null
  cache.set(String(peerKey), { ...ans, site: hit.site, query: hit.query, at: Date.now() })
  if (cache.size > 50) { const k = cache.keys().next().value; cache.delete(k) }
  return ans
}

/** 取一次（取完清空，避免同一份资料反复注入） */
export function takeWiki(peerKey, maxAgeMs = 10 * 60000) {
  const k = String(peerKey)
  const v = cache.get(k)
  if (!v) return null
  cache.delete(k)
  if (Date.now() - v.at > maxAgeMs) return null
  return v
}

export function clearWikiCache() { cache.clear() }
