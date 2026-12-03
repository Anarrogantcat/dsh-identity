// 看图描述不能污染意图判定：描述里常出现「画面/画风」，会被画图正则当成要画图
import { join } from 'node:path'
import { rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-test-vision-intent'
try { rmSync(HOME, { recursive: true, force: true }) } catch {}
process.env.DSH_HOME = HOME
mkdirSync(HOME + '/profiles/desktop', { recursive: true })
writeFileSync(HOME + '/profiles/desktop/cordis.patch.yml', '- id: dsh-identity\n  config: {}\n', 'utf8')

const base = pathToFileURL(join(process.cwd(), 'lib')).href + '/'
const { ensureDirs } = await import(base + 'store.js')
ensureDirs()

// 和 gate 里同一套规则
const drawWords = /(画|绘|出图|生成|来一[张个]|来张|做[一张个]|整一[张个]|给我画|帮我画|画一[张个])/
const stripVision = (s) => String(s ?? '').split('\n（我看到的图：')[0]

const ok = []
const T = (n, c, e) => ok.push([n, !!c, e])

// ① 只看原话时不该命中
const wrapped = '大肥鱼看看\n（我看到的图：这是一张游戏截图，画面中有一位粉发角色站在草地上，画风偏二次元，左上角有 UI 元素）'
T('原话没有画图意图', !drawWords.test(stripVision(wrapped)), stripVision(wrapped))
T('整段（含描述）会误命中「画」', drawWords.test(wrapped))

// ② 真要说画，剥掉描述也要判得出来
const real = '帮我画一张这个角色的图\n（我看到的图：游戏截图，画面里是粉色头发的角色）'
T('真想画时仍能命中', drawWords.test(stripVision(real)), stripVision(real))

// ③ 没有描述时原样返回
T('无描述原样', stripVision('随便聊聊') === '随便聊聊')

let bad = 0
for (const [n, good, e] of ok) { if (good) console.log('OK  ' + n); else { bad++; console.log('FAIL ' + n + '  ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
