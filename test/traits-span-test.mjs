/** 单群长期也能升级：跨群或跨天，满足一个就算稳定 */
const L = await import(new URL('../lib/lifecycle.js', import.meta.url).href)
const DAY = 86400000
const now = Date.parse('2026-12-01T12:00:00Z')
const mk = (id) => ({ id, text: id, status: 'tentative', evidence: [], confirmedBy: [], refutedBy: [] })

const ok = []
const T = (n, pass, e) => ok.push([n, pass, e])

// 单群、跨 3 天、没有真人认可
let a = mk('单群跨三天')
for (const d of [4, 2, 0]) a = L.addEvidence(a, { kind: 'self', at: new Date(now - d * DAY).toISOString(), g: 'g1' }, now, { crossGroupRequired: true })
a = L.recompute(a, now, { crossGroupRequired: true })
T('单群跨三天可以升 durable', a.status === 'durable', a.status)
T('不再标记为情境性', !a.contextual, a.contextual)

// 单群、同一天三条
let b = mk('单群同一天')
for (let i = 0; i < 3; i++) b = L.addEvidence(b, { kind: 'self', at: new Date(now - i * 60000).toISOString(), g: 'g1' }, now, { crossGroupRequired: true })
b = L.recompute(b, now, { crossGroupRequired: true })
T('同一天三条不升', b.status === 'tentative', b.status)
T('同一天的单群表现标成情境性', b.contextual === true, b.contextual)

// 单群、只跨 2 天
let c = mk('单群跨两天')
for (const d of [1, 1, 0]) c = L.addEvidence(c, { kind: 'self', at: new Date(now - d * DAY).toISOString(), g: 'g1' }, now, { crossGroupRequired: true })
c = L.recompute(c, now, { crossGroupRequired: true })
T('只跨两天不升', c.status === 'tentative', c.status)

// 跨群仍然有效
let d = mk('跨两群')
for (const [i, g] of ['g1', 'g2', 'g1'].entries()) d = L.addEvidence(d, { kind: 'self', at: new Date(now - (4 - i * 2) * DAY).toISOString(), g }, now, { crossGroupRequired: true })
d = L.recompute(d, now, { crossGroupRequired: true })
T('跨群照样升', d.status === 'durable', d.status)

// 被质疑过一次、后来又被确认：经得起质疑，算真人参与过
let e = mk('被质疑过又站住')
// 同一天、三个不同来源：独立证据=3，但没人确认过（避免跨天路径干扰本用例）
for (let i = 0; i < 3; i++) e = L.addEvidence(e, { kind: 'feedback', by: 'u' + i, at: new Date(now - i * 60000).toISOString(), g: 'g1' }, now, { crossGroupRequired: true })
e = L.refuteWith(e, { ref: 'r1', by: 'u2' }, now, { crossGroupRequired: true })
e = L.confirmWith(e, { ref: 'c1', by: 'u1' }, now, { crossGroupRequired: true })
T('被质疑过又站住可以升', e.status === 'durable', e.status)
T('认证来源标为 objected', e.certifiedBy === 'objected', e.certifiedBy)

let bad = 0
for (const [n, pass, e] of ok) { if (pass) console.log('OK   ' + n); else { bad++; console.log('FAIL ' + n + ' ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
