/** 主动提旧事：隔一天、够可信、别连着提同一件 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-oldstory-'))
delete process.env.QQBOT_REFINE_HOME
const url = (p) => new URL(p, import.meta.url).href
const { ensureStore } = await import(url('../lib/config.js'))
const { ensureDirs, peerKey } = await import(url('../lib/store.js'))
ensureStore(); ensureDirs()
const M = await import(url('../lib/memory.js'))

const PK = peerKey('group', '11')
const now = Date.now()
const day = 86400000
M.addMemory(PK, { text: '老王说下周要去爬山', origin: 'user', at: new Date(now - 3 * day).toISOString(), importance: 0.9 })
M.addMemory(PK, { text: '今天刚发生的新鲜事', origin: 'user', at: new Date(now - 60000).toISOString(), importance: 0.9 })
M.addMemory(PK, { text: '本鱼猜测的模糊印象', origin: 'agent', at: new Date(now - 5 * day).toISOString(), importance: 0.3 })

const ok = []
const T = (n, pass, e) => ok.push([n, pass, e])
const first = M.oldStory(PK, { now })
T('取到隔天的旧事', !!first && first.text.includes('爬山'), first && first.text)
T('不会取今天的新事', !first || !first.text.includes('新鲜事'), first && first.text)
T('置信不够的不提', !first || !first.text.includes('猜测'), first && first.text)
T('每天只提一件：第二件同一天不给', M.oldStory(PK, { now: now + 60000 }) === null)
T('同一件事三小时内不重复提', M.oldStory(PK, { now: now + 3600000 }) === null)
T('隔满三天才能再提同一件', !!M.oldStory(PK, { now: now + 4 * day }))

let bad = 0
for (const [n, pass, e] of ok) { if (pass) console.log('OK   ' + n); else { bad++; console.log('FAIL ' + n + ' ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
