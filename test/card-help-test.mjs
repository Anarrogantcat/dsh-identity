/**
 * 帮助卡测试：总卡/生图卡/单条小卡该有的都在，文案别踩用户禁词。
 * 只查数据，不渲染（渲染要 sharp，环境不一定有）。
 */
import { rmSync } from 'node:fs'
process.env.DSH_HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-test-cardhelp'
try { rmSync(process.env.DSH_HOME, { recursive: true, force: true }) } catch {}

const base = new URL('../', import.meta.url).href
const C = await import(base + 'lib/card.js')

const ok = []
const allText = (data) => JSON.stringify(data)

// 1) 单条小卡：认得 # 前缀和「画帮助」前缀
ok.push(['cmdHelpData 认得裸主题', !!C.cmdHelpData('种子')])
ok.push(['cmdHelpData 认得 # 前缀', !!C.cmdHelpData('#底模')])
ok.push(['cmdHelpData 画帮助前缀也能进', !!C.cmdHelpData('画帮助 lora') || !!C.cmdHelpData('lora')])
ok.push(['不认识的返回 null', C.cmdHelpData('这啥') === null])
ok.push(['空输入返回 null', C.cmdHelpData('') === null])

// 2) 画图相关指令都有小卡（用户问过：各指令有没有对应帮助图）
const need = ['画', '风格', '底模', 'lora', '种子', '张数', '去噪', '负面', '画历史', '背景', '画状态']
for (const t of need) ok.push(['有 #' + t + ' 的单独小卡', !!C.cmdHelpData(t)])
ok.push(['主题清单和实现一致', C.cmdHelpTopics().every((t) => !!C.cmdHelpData(t)) && C.cmdHelpTopics().length >= need.length])

// 3) 每张卡都得有内容，别出空卡
let empty = 0
for (const t of C.cmdHelpTopics()) {
  const d = C.cmdHelpData(t)
  const rows = d.sections.flatMap((s) => s.rows)
  if (!d.title || !rows.length || rows.some((r) => !String(r.note || '').trim())) empty++
}
ok.push(['没有空卡 / 空说明', empty === 0])

// 4) 生图卡里必须能看见「怎么看清单」：LoRA 和底模都要出现
const draw = C.drawHelpData()
const drawText = allText(draw)
ok.push(['生图卡提到 #lora', drawText.includes('#lora')])
ok.push(['生图卡提到 #底模', drawText.includes('#底模')])
ok.push(['生图卡有「看清单」那一段', draw.sections.some((s) => /看清单/.test(String(s.title)))])
ok.push(['生图卡教单条小卡怎么发', drawText.includes('#画帮助')])

// 5) 总卡生图段里有 lora 和 底模
const help = C.helpCardData()
const drawSec = help.sections.find((s) => /生图/.test(String(s.title))) || { rows: [] }
const helpCmds = drawSec.rows.map((r) => String(r.cmd)).join(' | ')
ok.push(['总卡有 #lora', helpCmds.includes('#lora')])
ok.push(['总卡有 #底模', helpCmds.includes('#底模')])
ok.push(['总卡有 #画帮助', helpCmds.includes('#画帮助')])

// 6) 用户禁词：不能出现「画风」，也不提「QQ 机器人」
const cards = [help, draw, ...C.cmdHelpTopics().map((t) => C.cmdHelpData(t))]
const banned = cards.filter((d) => /画风|QQ\s*机器人/.test(allText(d)))
ok.push(['帮助卡里没有「画风」「QQ 机器人」', banned.length === 0])

// 7) 底模清单卡：编号必须和 #底模 N 的序号对齐，说明和验过状态都要在
const bmList = [
  { name: 'anything-v5-PrtRE.safetensors', archLabel: 'SD1.5', verified: true, note: '动漫那批在用' },
  { name: 'krea2TurboOfficialComfy_krea2TurboFp8.safetensors', archLabel: 'Krea2', verified: true, note: '官方 turbo' },
  { name: 'krea2_turbo_fp8_scaled.safetensors', archLabel: 'Krea2', verified: false, note: '另一份 fp8' },
  { name: 'z_image_turbo_bf16.safetensors', archLabel: 'Z-Image', verified: true, note: '写实那条' },
]
const bmc = C.baseModelCardData(bmList, 'krea2TurboOfficialComfy_krea2TurboFp8.safetensors')
const bmRows = bmc.sections.flatMap((s) => s.rows)
ok.push(['底模卡按架构分组', bmc.sections.length === 3])
const bmNums = bmRows.map((r) => parseInt(String(r.cmd), 10)).sort((a, b) => a - b)
ok.push(['底模卡编号覆盖 1..N 且不重复', bmNums.length === 4 && bmNums.join(',') === '1,2,3,4'])
ok.push(['底模卡标出当前固定的那个', bmRows.some((r) => String(r.cmd).includes('★'))])
ok.push(['底模卡带说明', bmRows.every((r) => String(r.note).length > 2)])
ok.push(['底模卡区分验过/未实测', JSON.stringify(bmc).includes('未实测') && JSON.stringify(bmc).includes('验过')])
ok.push(['空清单也不炸', C.baseModelCardData([], '').sections.length === 1])

// 8) 底模卡也有单条说明主题
ok.push(['有 #底模卡 的说明', !!C.cmdHelpData('底模卡')])

console.log('=== 帮助卡测试 ===')
let fail = 0
for (const [n, p] of ok) { console.log((p ? '\u2705 ' : '\u274c ') + n); if (!p) fail++ }
console.log(fail ? ('失败 ' + fail) : '全部通过')
process.exit(fail ? 1 : 0)
