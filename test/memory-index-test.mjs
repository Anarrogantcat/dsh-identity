/** 记忆双索引：按时间取、按人取、自然说法翻条件 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-memidx-'))
delete process.env.QQBOT_REFINE_HOME
const url = (p) => new URL(p, import.meta.url).href
const { ensureStore } = await import(url('../lib/config.js'))
const { ensureDirs, peerKey } = await import(url('../lib/store.js'))
ensureStore(); ensureDirs()
const M = await import(url('../lib/memory.js'))

const PK = peerKey('group', '9')
const now = Date.now()
const day = 86400000
M.addMemory(PK, { text: '今天老王说他要换工作', by: 'u1', about: 'u1', at: new Date(now - 3600000).toISOString(), importance: 0.7 })
M.addMemory(PK, { text: '前天群里在聊新版本抽卡', at: new Date(now - 2 * day).toISOString(), importance: 0.6 })
M.addMemory(PK, { text: '一周前定过组队时间', at: new Date(now - 7 * day).toISOString(), importance: 0.5 })

const ok = []
const T = (n, pass, e) => ok.push([n, pass, e])
T('今天的事在 24h 窗口里', M.byTime(PK, { fromMs: now - day, toMs: now }).some((i) => i.text.includes('换工作')))
T('前天的事不在 24h 窗口里', !M.byTime(PK, { fromMs: now - day, toMs: now }).some((i) => i.text.includes('抽卡')))
T('前天窗口能取到前天的事', M.byTime(PK, { fromMs: now - 3 * day, toMs: now - 1.5 * day }).some((i) => i.text.includes('抽卡')))
const q1 = M.parseRecallQuery('前天聊了啥', now)
T('「前天」翻成时间窗', q1.hasTime === true && q1.toMs <= now - day + 60000)
const q2 = M.parseRecallQuery('三天前说过什么', now)
T('「三天前」翻成时间窗', q2.hasTime === true && q2.fromMs <= now - 3 * day)
const q3 = M.parseRecallQuery('关于老王的事', now)
T('「关于谁」翻成人名', q3.who === '老王')
T('按人优先：问老王不会答抽卡', M.recallNatural(PK, '关于老王', {}, 5).every((i) => !i.text.includes('抽卡')))
T('问旧时间能翻出旧事', M.recallNatural(PK, '一周前的事', {}, 5).some((i) => i.text.includes('组队')))

let bad = 0
for (const [n, pass, e] of ok) { if (pass) console.log('OK   ' + n); else { bad++; console.log('FAIL ' + n + ' ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
