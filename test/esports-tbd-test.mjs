/** 赛事数据卫生：TBD 占位行不入库、同场不重复 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-esports-'))
delete process.env.QQBOT_REFINE_HOME
const url = (p) => new URL(p, import.meta.url).href
const { ensureStore } = await import(url('../lib/config.js'))
const { ensureDirs } = await import(url('../lib/store.js'))
ensureStore(); ensureDirs()
const E = await import(url('../lib/esports.js'))

const ok = []
const T = (n, pass, e) => ok.push([n, pass, e])
T('TBD 判为占位', E.isPlaceholder({ team1: 'TBD', team2: 'GEN' }) === true)
T('空队名判为占位', E.isPlaceholder({ team1: '', team2: 'BLG' }) === true)
T('真队名不是占位', E.isPlaceholder({ team1: 'GEN', team2: 'BLG' }) === false)

const rows = [
  { date: '2026-11-15', time: '03:00', league: 'Worlds', team1: 'TBD', team2: 'TBD' },
  { date: '2026-11-15', time: '03:00', league: 'Worlds', team1: 'TBD', team2: 'GEN' },
  { date: '2026-11-15', time: '03:00', league: 'Worlds', team1: 'GEN', team2: 'BLG', state: 'inProgress' },
]
const deduped = E.dedupeSchedule(rows)
T('同场只留一条', deduped.length === 1, deduped.length)
T('留下有真队名的那条', deduped[0] && deduped[0].team1 === 'GEN' && deduped[0].team2 === 'BLG', deduped[0])
T('已完赛的占位保留', E.dedupeSchedule([{ date: '2026-11-10', time: '14:00', league: 'LPL', team1: 'TBD', team2: 'TBD', state: 'completed' }]).length === 1)
T('不同时间不算重复', E.dedupeSchedule([
  { date: '2026-11-15', time: '03:00', league: 'Worlds', team1: 'GEN', team2: 'BLG' },
  { date: '2026-11-15', time: '06:00', league: 'Worlds', team1: 'T1', team2: 'JDG' },
]).length === 2)

E.addMatch({ date: '2026-11-15', time: '03:00', league: 'Worlds', team1: 'TBD', team2: 'TBD' })
E.addMatch({ date: '2026-11-15', time: '03:00', league: 'Worlds', team1: 'TBD', team2: 'GEN' })
E.addMatch({ date: '2026-11-15', time: '03:00', league: 'Worlds', team1: 'GEN', team2: 'BLG', state: 'inProgress' })
const removed = E.cleanPlaceholders()
const left = E.loadMatches()
T('清库清掉两条占位', removed === 2, removed)
T('清完只剩真队名', left.length === 1 && left[0].team1 === 'GEN', left.map((m) => m.team1 + '/' + m.team2))

// 清同场重复：主客顺序反过来也算同一场
E.addMatch({ date: '2026-11-12', time: '14:00', league: 'LCP', team1: 'SGW', team2: 'NTH' })
E.addMatch({ date: '2026-11-12', time: '14:00', league: 'LCP', team1: 'NTH', team2: 'SGW', score: '0:3', winner: 'SGW', state: 'completed' })
const dups = E.cleanDuplicates()
const rowsLeft = E.loadMatches().filter((m) => m.date === '2026-11-12')
T('同场重复（主客反了）只留一条', rowsLeft.length === 1, rowsLeft.length)
T('留下信息更全的那条', rowsLeft[0] && rowsLeft[0].score === '0:3', rowsLeft[0] && rowsLeft[0].score)
T('去重计数正确', dups >= 1, dups)

let bad = 0
for (const [n, pass, e] of ok) { if (pass) console.log('OK   ' + n); else { bad++; console.log('FAIL ' + n + ' ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
