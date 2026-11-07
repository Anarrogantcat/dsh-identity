/** 主动搭话：只测「该不该说、能不能说」，模板骨架已删除 */
import { join } from 'node:path'
process.env.DSH_HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-test-home5'
const base = new URL('../lib/', import.meta.url).href
const P = await import(base + 'proactive.js')
const S = await import(base + 'state.js')
const { ensureDirs } = await import(base + 'store.js')
ensureDirs()

const ok = []
ok.push(['骨架模板已彻底删除', typeof P.buildTemplate === 'undefined'])
ok.push(['llm 没配时不硬凑话', (await P.buildHybrid({ proactive: { mode: 'hybrid' } }, null, {})) === null])
const hint = P.memoryHintOf([{ text: '密码是 123' }, { text: '她说下周要去爬山' }])
ok.push(['记忆提示过滤敏感', hint === '她说下周要去爬山'])
ok.push(['llm 未配置时返回 null', (await P.buildWithLlm({ proactive: {} }, null, {})) === null])
const nowMs = Date.now()
ok.push(['刚有人说话时先不插话', P.tooSoonAfterInbound(new Date(nowMs - 4000).toISOString(), nowMs, 60) === true])
ok.push(['静了两分钟就可以开口', P.tooSoonAfterInbound(new Date(nowMs - 120000).toISOString(), nowMs, 60) === false])
ok.push(['没有 inbound 记录时不拦', P.tooSoonAfterInbound('', nowMs, 60) === false])
ok.push(['配 0 等于不拦', P.tooSoonAfterInbound(new Date(nowMs - 1000).toISOString(), nowMs, 0) === false])
S.touchLastMsg('G1'); ok.push(['记录最后消息', S.lastMsgAt('G1') > 0])
S.markProactive('G1'); ok.push(['记录主动时间', S.lastProactiveAt('G1') > 0])

let fail = 0
for (const [n, v] of ok) { console.log((v ? '✅ ' : '❌ ') + n); if (!v) fail++ }
console.log(fail ? ('失败 ' + fail) : '全部通过')
process.exitCode = fail ? 1 : 0
