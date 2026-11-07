/** 记忆按人归属：谁的事归谁，别串人 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-memabout-'))
delete process.env.QQBOT_REFINE_HOME

const { ensureStore } = await import(new URL('../lib/config.js', import.meta.url).href)
const { ensureDirs, peerKey } = await import(new URL('../lib/store.js', import.meta.url).href)
ensureStore(); ensureDirs()
const M = await import(new URL('../lib/memory.js', import.meta.url).href)
const PK = peerKey('group', '1')
const ok = []
const T = (n, pass, e) => ok.push([n, pass, e])

M.addMemory(PK, { text: '她养了两只猫，一只叫煤球', by: 'u1', about: 'u1', importance: 0.8 })
M.addMemory(PK, { text: '他天天打原神到三点', by: 'u2', about: 'u2', importance: 0.6 })

const a1 = M.recallAbout(PK, { who: 'u1' })
T('按人取到自己的事', a1.length === 1 && a1[0].text.includes('猫'), a1.length)
const a2 = M.recallAbout(PK, { who: 'u2' })
T('按人取到另一个人的事', a2.length === 1 && a2[0].text.includes('原神'), a2.length)
T('不会串到别人', !a2.some((i) => i.text.includes('猫')), a2.map(i => i.text))
T('按名字也能搜到', M.recallAbout(PK, { nick: '煤球' }).length === 1)
M.addMemory(PK, { text: 'u3 说 u2 爱喝茶', by: 'u3', about: 'u2', importance: 0.7 })
T('谁说的不是说的谁：by 不能当 about', M.recallAbout(PK, { who: 'u3' }).every((i) => !i.text.includes('爱喝茶')), M.recallAbout(PK, { who: 'u3' }).map((i) => i.text))
T('说的谁才取得到', M.recallAbout(PK, { who: 'u2' }).some((i) => i.text.includes('爱喝茶')))
T('没给条件返回空', M.recallAbout(PK, {}).length === 0)

let bad = 0
for (const [n, pass, e] of ok) { if (pass) console.log('OK   ' + n); else { bad++; console.log('FAIL ' + n + ' ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
