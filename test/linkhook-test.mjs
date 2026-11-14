/** 读链接：抠链接、取标题摘要、抓不到就说抓不到 */
const L = await import(new URL('../lib/linkhook.js', import.meta.url).href)
const ok = []
const T = (n, pass, e) => ok.push([n, pass, e])

T('从一句话里抠出链接', L.extractLinks('快看这个 https://www.bilibili.com/opus/123 挺有意思').length === 1)
T('一句话里最多取两条', L.extractLinks('https://a.com/1 https://b.com/2 https://c.com/3').length === 2)
T('中文标点不算进链接', L.extractLinks('看这个https://x.com/a，好看').every((u) => !u.endsWith('，')))
T('没链接返回空', L.extractLinks('今天吃啥').length === 0)

const html = '<html><head><title>标题A</title><meta property="og:description" content="这是一段摘要&amp;测试"></head><body>x</body></html>'
const d = L.digestHtml(html)
T('取到标题', d.title === '标题A', d.title)
T('摘要去转义', d.desc === '这是一段摘要&测试', d.desc)

const fake = (body, ct = 'text/html') => async () => ({ ok: true, headers: { get: () => ct }, text: async () => body })
const r1 = await L.readLink('https://example.com/a', { fetchImpl: fake(html) })
T('抓到标题和摘要', !!r1 && r1.title === '标题A')
T('非网页内容不读', (await L.readLink('https://example.com/a.png', { fetchImpl: fake('x', 'image/png') })) === null)
T('HTTP 失败返回 null', (await L.readLink('https://example.com/a', { fetchImpl: async () => ({ ok: false, headers: { get: () => '' }, text: async () => '' }) })) === null)
T('空页面返回 null', (await L.readLink('https://example.com/a', { fetchImpl: fake('<html></html>') })) === null)

const got = await L.prefetchLinks('g_1', '看看 https://example.com/a', { fetchImpl: fake(html) })
T('预取后能取到', got.length === 1 && L.takeLinks('g_1').length === 1)
T('取过就没了', L.takeLinks('g_1').length === 0)

// B 站动态：有 cookie 才调详情接口；正文从 modules 里抽
const dyn = { code: 0, data: { item: { modules: {
  module_author: { name: '哔哩哔哩英雄联盟赛事' },
  module_dynamic: { desc: { text: '恭喜 GEN 拿下赛点！', rich_text_nodes: [] } },
} } } }
T('没 cookie 不走 B 站接口', (await L.readBiliOpus('https://www.bilibili.com/opus/123', { cookie: '', timeoutMs: 3000 })) === null)
const got2 = await L.readBiliOpus('https://www.bilibili.com/opus/123', {
  cookie: 'SESSDATA=fake; bili_jct=fake',
  timeoutMs: 3000,
  fetchImpl: async () => ({ ok: true, json: async () => dyn, headers: { get: () => 'application/json' } }),
})
T('有 cookie 能取到动态正文', !!got2 && got2.desc.includes('赛点'), got2)
const d2 = L.digestBiliDynamic(dyn)
T('正文带作者名', d2 && d2.title.includes('英雄联盟赛事'), d2 && d2.title)
T('风控码不当成内容', L.digestBiliDynamic({ code: -352, data: null }) === null)
T('非 B 站链接不走专用通道', (await L.readBiliOpus('https://example.com/a', { cookie: 'x' })) === null)

let bad = 0
for (const [n, pass, e] of ok) { if (pass) console.log('OK   ' + n); else { bad++; console.log('FAIL ' + n + ' ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
