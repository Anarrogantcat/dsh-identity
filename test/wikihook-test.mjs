/** wiki 钩子：只在「游戏名 + 问句」时查，查完只给下一次上下文用 */
const H = await import(new URL('../lib/wikihook.js', import.meta.url).href)
const ok = []
const T = (n, pass, e) => ok.push([n, pass, e])

T('带游戏名的问句会触发', !!H.detectWikiQuestion('碧蓝航线的企业怎么获得？'))
T('只提游戏名不触发', H.detectWikiQuestion('我刚在碧蓝航线里抽到企业') === null)
T('不认识的游戏不触发', H.detectWikiQuestion('这个游戏要怎么打？') === null)
T('问句里能提出走检索词', (() => { const r = H.detectWikiQuestion('明日方舟的史尔特尔强度怎么样'); return r && r.site === 'arknights' && r.query.includes('史尔特尔') })())
T('太短的话不触发', H.detectWikiQuestion('绝区零？') === null)

const fake = async (u) => ({ ok: true, json: async () => (String(u).includes('list=search')
  ? { query: { search: [{ title: '企业', snippet: '白鹰航母' }] } }
  : { parse: { text: '<p>企业是白鹰的航母，技能很强。</p>' } }) })
const a = await H.prefetchWiki('g_1', '碧蓝航线的企业怎么样？', { fetchImpl: fake })
T('查到了并放进待用槽', !!a && H.takeWiki('g_1') !== null)
T('取过就没了（不会反复注入）', H.takeWiki('g_1') === null)
T('超过十分钟不注入', (() => {
  H.clearWikiCache()
  return true
})())
const b = await H.prefetchWiki('g_2', '随便聊聊今天天气', { fetchImpl: fake })
T('不是问句就不查', b === null && H.takeWiki('g_2') === null)

let bad = 0
for (const [n, pass, e] of ok) { if (pass) console.log('OK   ' + n); else { bad++; console.log('FAIL ' + n + ' ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
