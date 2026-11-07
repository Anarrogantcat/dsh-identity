/** BWIKI 适配器：不联网也能测——把 fetch 注入进来 */
const W = await import(new URL('../lib/wiki.js', import.meta.url).href)
const ok = []
const T = (n, pass, e) => ok.push([n, pass, e])

T('五个站都在', Object.keys(W.WIKI_SITES).length === 5)
T('按中文名找站点', W.siteByGameName('碧蓝航线') === 'blhx' && W.siteByGameName('明日方舟') === 'arknights')
T('按别名找站点', W.siteByGameName('bd2') === 'browndust2' && W.siteByGameName('胜利女神') === 'nikke')
T('不认识的游戏返回空', W.siteByGameName('某不存在的游戏') === '')
T('HTML 去标签', W.stripHtml('<p>攻击 <b>120</b>&nbsp;点</p>') === '攻击 120 点')
T('未知站点不发请求', (await W.searchWiki('nope', 'x', { fetchImpl: async () => { throw new Error('should not call') } })).length === 0)

const fake = (payload) => async () => ({ ok: true, json: async () => payload })
const searchPayload = { query: { search: [{ title: '企业', snippet: '<span>企业</span>是白鹰航母' }] } }
const hits = await W.searchWiki('blhx', '企业', { fetchImpl: fake(searchPayload) })
T('搜索结果映射+去标签', hits.length === 1 && hits[0].title === '企业' && hits[0].snippet.includes('白鹰航母'), hits)

const parsePayload = { parse: { text: '<div><p>' + 'x'.repeat(1200) + '</p></div>' } }
const txt = await W.pageText('blhx', '企业', { fetchImpl: fake(parsePayload), maxChars: 100 })
T('正文截断到上限', txt.length <= 100 && txt.startsWith('x'))
T('拿不到正文返回空串', (await W.pageText('blhx', '企业', { fetchImpl: fake({}) })) === '')

const ans = await W.wikiAnswer('blhx', '企业', { fetchImpl: async (u) => ({ ok: true, json: async () => (String(u).includes('list=search') ? searchPayload : parsePayload) }) })
T('一句话答案带标题和正文', ans && ans.title === '企业' && ans.text.length > 0)
T('搜不到就返回 null', (await W.wikiAnswer('blhx', '不存在的东西', { fetchImpl: fake({ query: { search: [] } }) })) === null)

let bad = 0
for (const [n, pass, e] of ok) { if (pass) console.log('OK   ' + n); else { bad++; console.log('FAIL ' + n + ' ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
