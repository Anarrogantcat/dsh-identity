/**
 * 画风测试（不连 ComfyUI）：注册表 / 识别 / 提示词组装 / 工作流注入。
 * 关键点：txt2img 和 img2img 的节点 id 不一样，样式必须按 class_type 找节点，不能写死 2/3/5。
 */
process.env.DSH_HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-dev-draw-style'
import { rmSync, mkdirSync } from 'node:fs'
const HOME = process.env.DSH_HOME
try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }
mkdirSync(HOME + '/profiles/desktop', { recursive: true })
const base = new URL('../lib/', import.meta.url)
const D = await import(new URL('draw.js', base))
const { readFileSync } = await import('node:fs')

const ok = []
const A = (n, c, e) => ok.push([n, !!c, e])
const cfg = { draw: { character: 'auto' } }
const wfTxt = JSON.parse(readFileSync(new URL('../assets/comfyui/sd15_txt2img.json', import.meta.url), 'utf8'))
const wfRef = JSON.parse(readFileSync(new URL('../assets/comfyui/sd15_img2img.json', import.meta.url), 'utf8'))

// ── 注册表 ──
const book = D.loadStyleBook(cfg)
A('内置画风 ≥5 个', Object.keys(book.styles).length >= 5, Object.keys(book.styles))
A('每个画风有 label/positive', Object.values(book.styles).every((s) => s.label && s.positive), book.styles)
const list = D.listStyles(cfg)
A('列表带默认标记', list.filter((x) => x.isDefault).length === 1, list.map((x) => x.name + (x.isDefault ? '*' : '')))

// ── 解析 ──
const pixel = D.resolveStyle(cfg, 'pixel')
A('pixel 解析出参数', pixel && pixel.label === '像素' && pixel.width === 512 && pixel.steps === 20, pixel)
A('未知画风返回 null', D.resolveStyle(cfg, 'mecha') === null)
A('空名返回 null', D.resolveStyle(cfg, '') === null)
const anime = D.defaultStyle(cfg)
A('默认画风可用', !!anime && anime.name === 'anime', anime && anime.name)

// cfg 覆盖：改默认 + 改一个画风的参数
const cfg2 = { draw: { style: 'watercolor', styles: { anime: { label: '自家动漫', steps: 30 } } } }
A('cfg 改默认画风', D.defaultStyle(cfg2).name === 'watercolor', D.defaultStyle(cfg2) && D.defaultStyle(cfg2).name)
const custom = D.resolveStyle(cfg2, 'anime')
A('cfg 覆盖内置字段（浅合并）', custom.label === '自家动漫' && custom.steps === 30 && custom.positive.length > 0, custom)

// ── 句子识别（0 token） ──
A('认出水彩', D.detectStyle(cfg, '用水彩画一只大肥鱼') === 'watercolor')
A('认出像素', D.detectStyle(cfg, '来张像素风的') === 'pixel')
A('认出线稿', D.detectStyle(cfg, '先出个线稿看看') === 'sketch')
A('没提画风就空', D.detectStyle(cfg, '画个大肥鱼在吃饭') === '', D.detectStyle(cfg, '画个大肥鱼在吃饭'))

// ── 提示词组装 ──
const p1 = D.buildDrawPrompt('大肥鱼抱着饭碗', { character: 'auto', style: pixel })
A('画风前缀在最前', p1.startsWith(pixel.positive), p1.slice(0, 60))
A('提到角色就带角色底子', (p1.includes(D.BASE_PROMPT.slice(0, 40)) || p1.includes(D.BASE_PROMPT_SHORT.slice(0, 40))))
const p2 = D.buildDrawPrompt('一只猫', { character: 'auto', style: pixel })
A('没提角色就不带角色底子', !p2.includes(D.BASE_PROMPT.slice(0, 40)) && p2.includes('一只猫'), p2.slice(0, 80))
const p3 = D.buildDrawPrompt('一只猫', { character: 'free' })
A('character=free 保持原样', p3 === '一只猫', p3)
A('不传 style 时行为不变', D.buildDrawPrompt('一只猫', { character: 'lock' }) === D.BASE_PROMPT + ', 一只猫')

// ── 工作流注入：文生图 ──
const appliedTxt = D.applyStyle(wfTxt, D.resolveStyle(cfg, 'pixel'))
A('文生图：正向加画风前缀', wfTxt['2'].inputs.text.startsWith('pixel art'), wfTxt['2'].inputs.text.slice(0, 40))
A('文生图：反向加画风负词', /anti-aliasing/.test(wfTxt['3'].inputs.text), wfTxt['3'].inputs.text.slice(0, 80))
A('文生图：采样参数生效', wfTxt['5'].inputs.steps === 20 && wfTxt['5'].inputs.cfg === 7, appliedTxt)
A('文生图：底模没被乱改', wfTxt['1'].inputs.ckpt_name === 'anything-v5-PrtRE.safetensors')

// ── 工作流注入：图生图（节点 id 完全不同） ──
const appliedRef = D.applyStyle(wfRef, D.resolveStyle(cfg, 'watercolor'))
A('图生图：正向节点是 3 不是 2', wfRef['3'].inputs.text.startsWith('watercolor painting'), wfRef['3'].inputs.text.slice(0, 40))
A('图生图：反向节点是 4', /heavy black outline/.test(wfRef['4'].inputs.text), wfRef['4'].inputs.text.slice(0, 80))
A('图生图：采样器是 6', wfRef['6'].inputs.steps === 26 && wfRef['6'].inputs.cfg === 6.5, appliedRef)
A('图生图：denoise 没被弄坏', wfRef['6'].inputs.denoise === 0.6)

// ── 画风能换底模（有就换，没有就不动） ──
const wfCk = JSON.parse(JSON.stringify(wfTxt))
const custom2 = { ...D.resolveStyle(cfg, 'anime'), ckpt: 'other-model.safetensors' }
D.applyStyle(wfCk, custom2)
A('画风可以指定底模', wfCk['1'].inputs.ckpt_name === 'other-model.safetensors', wfCk['1'].inputs.ckpt_name)

// ── 确认文案带画风 ──
const draft = D.draftMessage({ userText: '大肥鱼抱着饭碗', style: 'pixel', styleLabel: '像素', width: 512, height: 512, steps: 20, ttl: 90 }, [])
A('确认文案标出风格', /风格：像素/.test(draft), draft)

console.log('=== 画风（注册表 / 识别 / 工作流注入）测试 ===')
let fail = 0
for (const [n, p, e] of ok) {
  console.log((p ? 'OK  ' : 'FAIL ') + n + (p ? '' : '   ' + JSON.stringify(e ?? null).slice(0, 200)))
  if (!p) fail++
}
console.log(fail ? ('失败 ' + fail) : ('全部通过 ' + ok.length + '/' + ok.length))
process.exitCode = fail ? 1 : 0

