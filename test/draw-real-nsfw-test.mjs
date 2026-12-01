/**
 * LoRA 接线 / NSFW 标记 / nsfw 画风开关（不连 ComfyUI）
 *
 * 注意：moodyRealMix_xhsEdition 是 NextDiT(Z-Image) 架构，不是 SD1.5/SDXL 的 checkpoint，
 * CheckpointLoaderSimple 加载会报 cap_embedder 尺寸不匹配——所以没做内置写实画风。
 * 这里只测通用能力：画风可以带 nsfw 标记、可以挂 LoRA。
 */
process.env.DSH_HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-dev-draw-real'
import { rmSync, mkdirSync, readFileSync } from 'node:fs'
const HOME = process.env.DSH_HOME
try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }
mkdirSync(HOME + '/profiles/desktop', { recursive: true })
const base = new URL('../lib/', import.meta.url)
const D = await import(new URL('draw.js', base))
const ok = []
const A = (n, c, e) => ok.push([n, !!c, e])
const wf = JSON.parse(readFileSync(new URL('../assets/comfyui/sd15_txt2img.json', import.meta.url), 'utf8'))

// 用户在面板里加的自定义画风（含 nsfw 标记）能解析出来
const cfg = {
  draw: {
    styles: {
      my_real: { label: '我的写实', positive: 'photorealistic', negative: 'anime', ckpt: 'some-sd15.safetensors', steps: 26 },
      my_nsfw: { label: '我的NSFW', positive: 'nsfw', negative: 'anime, minor, loli', nsfw: true },
    },
  },
}
const real = D.resolveStyle(cfg, 'my_real')
A('自定义写实画风解析', real && real.ckpt === 'some-sd15.safetensors' && real.steps === 26, real && real.ckpt)
A('自定义写实不标 nsfw', real && real.nsfw === false)
const ns = D.resolveStyle(cfg, 'my_nsfw')
A('自定义 NSFW 画风带标记', ns && ns.nsfw === true, ns && ns.label)
A('NSFW 负向词必须挡住未成年', /minor|loli/.test(ns.negative), ns.negative)
A('不认识的名字返回 null', D.resolveStyle(cfg, 'nope') === null)

// LoRA 接线：checkpoint → lora → sampler/clip
const withLora = { ...D.resolveStyle({ draw: {} }, 'anime'), lora: [{ name: 'test.safetensors', strength: 0.7 }] }
const wf2 = JSON.parse(JSON.stringify(wf))
const applied = D.applyStyle(wf2, withLora)
const loraNode = Object.values(wf2).find((n) => n.class_type === 'LoraLoader')
A('插入了 LoraLoader', !!loraNode && applied.lora && applied.lora[0] === 'test.safetensors', applied.lora)
A('LoRA 链在底模之后', loraNode && loraNode.inputs.model[0] === '1' && loraNode.inputs.clip[0] === '1', loraNode && loraNode.inputs)
A('采样器改吃 LoRA 输出', wf2['5'].inputs.model[0] === '90', wf2['5'].inputs.model)
A('两个文本编码都改吃 LoRA clip', wf2['2'].inputs.clip[0] === '90' && wf2['3'].inputs.clip[0] === '90', [wf2['2'].inputs.clip, wf2['3'].inputs.clip])

// 没 LoRA 的画风不动工作流
const wf3 = JSON.parse(JSON.stringify(wf))
D.applyStyle(wf3, D.resolveStyle({ draw: {} }, 'anime'))
A('不配 LoRA 时不插节点', !Object.values(wf3).some((n) => n.class_type === 'LoraLoader'))

// 多个 LoRA 串起来
const multi = { ...D.resolveStyle({ draw: {} }, 'anime'), lora: [{ name: 'a.safetensors', strength: 0.6 }, { name: 'b.safetensors', strength: 0.9 }] }
const wf4 = JSON.parse(JSON.stringify(wf))
D.applyStyle(wf4, multi)
A('两个 LoRA 串联', wf4['90'] && wf4['91'] && wf4['91'].inputs.model[0] === '90' && wf4['5'].inputs.model[0] === '91', [wf4['90'] && wf4['90'].inputs.model, wf4['91'] && wf4['91'].inputs.model])

console.log('=== LoRA 接线 / NSFW 标记 测试 ===')
let fail = 0
for (const [n, p, e] of ok) {
  console.log((p ? 'OK  ' : 'FAIL ') + n + (p ? '' : '   ' + JSON.stringify(e ?? null).slice(0, 160)))
  if (!p) fail++
}
console.log(fail ? ('失败 ' + fail) : ('全部通过 ' + ok.length + '/' + ok.length))
process.exitCode = fail ? 1 : 0
