/**
 * 读链接：群里甩来一个 URL，她不打开就只能说「打不开」。
 *
 * 做法跟 wiki 一样窄：只抓公开网页的标题 + 摘要（meta/og），
 * 不抓正文全页、不跟着跳转循环、登录墙/脚本页抓不到就老实说抓不到。
 */
const URL_RE = /https?:\/\/[^\s<>"'）)】]+/gi
const cache = new Map()

/** 从一句话里抠出链接（去重，最多 2 条） */
export function extractLinks(text = '') {
  const s = String(text ?? '')
  const out = []
  for (const m of s.matchAll(URL_RE)) {
    let u = m[0].replace(/[.,;:!?]+$/, '')
    if (!/^https?:\/\//i.test(u)) continue
    if (!out.includes(u)) out.push(u)
    if (out.length >= 2) break
  }
  return out
}

/** 从 HTML 里取标题和摘要，压成一句话 */
export function digestHtml(html = '') {
  const h = String(html)
  const pick = (re) => { const m = h.match(re); return m ? m[1] : '' }
  const un = (t) => String(t)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const title = un(pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i))
    || un(pick(/<title[^>]*>([\s\S]*?)<\/title>/i))
  const desc = un(pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i))
    || un(pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i))
  return { title: title.slice(0, 80), desc: desc.slice(0, 200) }
}

/**
 * 抓一个链接的标题和摘要。取不到就 null——不许编内容。
 */
export async function readLink(url, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const u = String(url || '').trim()
  if (!/^https?:\/\//i.test(u)) return null
  if (typeof fetchImpl !== 'function') return null
  try {
    const ac = new AbortController()
    const t = setTimeout(() => ac.abort(), Math.max(1500, Number(timeoutMs) || 8000))
    let res
    try {
      res = await fetchImpl(u, {
        signal: ac.signal,
        redirect: 'follow',
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; qqbot-refine/1.0)', 'accept-language': 'zh-CN,zh;q=0.9' },
      })
    } finally { clearTimeout(t) }
    if (!res || !res.ok) return null
    const ct = String(res.headers?.get?.('content-type') ?? '')
    if (ct && !/text\/html|application\/xhtml|text\/plain/i.test(ct)) return null
    const html = await res.text()
    const { title, desc } = digestHtml(html)
    if (!title && !desc) return null
    return { url: u, title, desc }
  } catch {
    return null
  }
}

/** 后台抓一次，放进该 peer 的待用槽（取完即弃，不是记忆） */
export async function prefetchLinks(peerKey, text, opts = {}) {
  const links = extractLinks(text)
  if (!links.length) return []
  const got = []
  for (const u of links) {
    const r = await readLink(u, opts)
    if (r) got.push(r)
  }
  if (got.length) {
    cache.set(String(peerKey), { items: got, at: Date.now() })
    if (cache.size > 50) { const k = cache.keys().next().value; cache.delete(k) }
  }
  return got
}

/** 取一次（取完清空，避免同一份链接反复注入） */
export function takeLinks(peerKey, maxAgeMs = 10 * 60000) {
  const k = String(peerKey)
  const v = cache.get(k)
  if (!v) return []
  cache.delete(k)
  if (Date.now() - v.at > maxAgeMs) return []
  return v.items
}

export function clearLinkCache() { cache.clear() }
