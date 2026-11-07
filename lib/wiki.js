/**
 * BWIKI 检索：MediaWiki API，无需登录。
 *
 * 为什么走接口而不是抓网页：wikitext/plaintext 都是结构化返回，
 * 不用砍 HTML，也不会把模板噪音（导航框、图注）喂进上下文。
 *
 * 五个站同源，只有站点代码不同：
 *   blhx 碧蓝航线 / arknights 明日方舟 / zzz 绝区零 / browndust2 棕色尘埃2 / nikke NIKKE
 */
export const WIKI_SITES = {
  blhx: '碧蓝航线',
  arknights: '明日方舟',
  zzz: '绝区零',
  browndust2: '棕色尘埃2',
  nikke: 'NIKKE',
}

const API = (site) => `https://wiki.biligame.com/${encodeURIComponent(site)}/api.php`

function withTimeout(ms) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), Math.max(1000, Number(ms) || 8000))
  return { signal: ac.signal, done: () => clearTimeout(t) }
}

async function apiJson(site, params, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  if (!WIKI_SITES[site]) return null
  if (typeof fetchImpl !== 'function') return null
  const qs = Object.entries({ ...params, format: 'json', utf8: 1 })
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')
  const { signal, done } = withTimeout(timeoutMs)
  try {
    const res = await fetchImpl(`${API(site)}?${qs}`, { signal, headers: { 'User-Agent': 'dsh-identity/1.0 (+qq bot)' } })
    if (!res || !res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    done()
  }
}

/** 去 HTML 标签、压空白；不保留链接里的噪声 */
export function stripHtml(html = '') {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    // BWIKI 页面头部混着界面文案（MediaWiki:PN / CopyToClipboard 之类），别喂进上下文
    .replace(/MediaWiki:[^\s]*/g, ' ')
    .replace(/\b(CopyToClipboard|PN|TabHeader|mw-parser-output)\b/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 搜索：返回 [{title, snippet}]，snippet 已去标签 */
export async function searchWiki(site, query, { limit = 3, ...opts } = {}) {
  const q = String(query ?? '').trim()
  if (!q) return []
  const j = await apiJson(site, { action: 'query', list: 'search', srsearch: q, srlimit: Math.max(1, Math.min(5, limit)) }, opts)
  const rows = j?.query?.search ?? []
  return rows
    .map((r) => ({ title: String(r?.title ?? ''), snippet: stripHtml(String(r?.snippet ?? '')) }))
    .filter((r) => r.title)
}

/** 取一页正文（纯文本，截断），拿不到返回空串 */
export async function pageText(site, title, { maxChars = 800, ...opts } = {}) {
  const t = String(title ?? '').trim()
  if (!t) return ''
  const j = await apiJson(site, { action: 'parse', page: t, prop: 'text', formatversion: 2, redirects: 1 }, opts)
  const html = j?.parse?.text
  if (!html) return ''
  return stripHtml(html).slice(0, Math.max(80, Number(maxChars) || 800))
}

/**
 * 一句话答案：先搜第一条，再取正文前几段。
 * 查不到就返回 null——不编。
 */
export async function wikiAnswer(site, query, { maxChars = 600, ...opts } = {}) {
  const hits = await searchWiki(site, query, { limit: 1, ...opts })
  if (!hits.length) return null
  const text = await pageText(site, hits[0].title, { maxChars, ...opts })
  if (!text) return { title: hits[0].title, snippet: hits[0].snippet, text: '' }
  return { title: hits[0].title, snippet: hits[0].snippet, text }
}

/** 按游戏名找站点代码：用户不会记得 blhx 这种缩写 */
export function siteByGameName(name = '') {
  const s = String(name)
  for (const [code, label] of Object.entries(WIKI_SITES)) {
    if (s.includes(label) || label.includes(s)) return code
  }
  if (/碧蓝|舰b|blhx/i.test(s)) return 'blhx'
  if (/方舟|明日方舟|arknights/i.test(s)) return 'arknights'
  if (/绝区零|zzz/i.test(s)) return 'zzz'
  if (/棕色|browndust|bd2/i.test(s)) return 'browndust2'
  if (/nikke|胜利女神/i.test(s)) return 'nikke'
  return ''
}
