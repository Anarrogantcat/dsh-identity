/** LoRA 合并/去冲突测试（纯函数，不连 ComfyUI） */
import { mergeLoras, loadLoraArchMap } from '../lib/draw.js'

const ok = []
const M = (name, strength, arch) => ({ name, strength, arch })

// 1) 基本合并
const a = mergeLoras([M('a.safetensors', 0.5, 'krea2'), M('b.safetensors', 0.4, 'krea2')], 'krea2')
ok.push(['两条都留下', a.list.length === 2 && a.skipped.length === 0])

// 2) 架构不符 → 跳过
const b = mergeLoras([M('k2.safetensors', 0.5, 'krea2'), M('z.safetensors', 0.5, 'zimage')], 'zimage')
ok.push(['架构不符会跳过', b.list.length === 1 && b.list[0].name === 'z.safetensors' && b.skipped.length === 1])

// 3) 同名 → 后者覆盖（用户显式优先于默认）
const c = mergeLoras([M('x.safetensors', 0.3, 'krea2'), M('x.safetensors', 0.8, 'krea2')], 'krea2')
ok.push(['同名后者覆盖', c.list.length === 1 && c.list[0].strength === 0.8])

// 4) 超 4 条截断
const many = Array.from({ length: 19 }, (_, i) => M('m' + i + '.safetensors', 0.2, 'krea2'))
const d = mergeLoras(many, 'krea2')
ok.push(['最多 16 条', d.list.length === 16 && d.skipped.length === 3])

// 5) 总强度超 2.0 等比缩
const e = mergeLoras([M('s0.safetensors', 1.0, 'krea2'), M('s1.safetensors', 1.0, 'krea2'), M('s2.safetensors', 1.0, 'krea2'), M('s3.safetensors', 1.0, 'krea2'), M('s4.safetensors', 1.0, 'krea2'), M('s5.safetensors', 1.0, 'krea2'), M('s6.safetensors', 1.0, 'krea2'), M('s7.safetensors', 1.0, 'krea2'), M('s8.safetensors', 1.0, 'krea2'), M('s9.safetensors', 1.0, 'krea2'), M('s10.safetensors', 1.0, 'krea2'), M('s11.safetensors', 1.0, 'krea2'), M('s12.safetensors', 1.0, 'krea2'), M('s13.safetensors', 1.0, 'krea2')], 'krea2')
const total = e.list.reduce((s, x) => s + x.strength, 0)
ok.push(['总强度压到 12 以内', total <= 12.15 && total > 9])

// 6) 空/坏输入不炸
ok.push(['空数组', mergeLoras([], 'krea2').list.length === 0])
ok.push(['null 不炸', mergeLoras(null, 'krea2').list.length === 0])
ok.push(['没名字的跳过', mergeLoras([M('', 0.5, 'krea2'), M('ok.safetensors', 0.5, 'krea2')], 'krea2').list.length === 1])

// 7) 强度非法回落 0.7，超上限夹到 1.5
// 单条测强度规则（两条以上会被总强度上限再缩一遍，测不准）
const f1 = mergeLoras([M('n.safetensors', 0, 'krea2')], 'krea2')
const f2 = mergeLoras([M('o.safetensors', 99, 'krea2')], 'krea2')
ok.push(['非法强度回落 0.7', f1.list[0].strength === 0.7])
ok.push(['过高夹到 8', f2.list[0].strength === 8])

// 8) 真实 lora-notes 的架构表读得到
const map = loadLoraArchMap({ fresh: true })
ok.push(['架构表有内容', map.size > 30])
ok.push(['超写实 v6 标成 krea2', map.get('Hyperrealistic_v6_krea2.safetensors') === 'krea2'])
ok.push(['NSS_MOSS 标成 zimage', map.get('NSS_MOSS_v2.safetensors') === 'zimage'])
ok.push(['大肥鱼本体标成 sd15', map.get('Dafeiyu_v1.safetensors') === 'sd15'])

// 9) 滑块类：负值保留、不吃总强度配额
const sl = mergeLoras([M('zoom.safetensors', -5, 'krea2')], 'krea2')
ok.push(['滑块负值保留', sl.list[0].strength === -5])
const mix = mergeLoras([M('a.safetensors', 0.8, 'krea2'), M('b.safetensors', 0.8, 'krea2'), M('zoom.safetensors', -6, 'krea2')], 'krea2')
ok.push(['滑块塞进组合也不炸', mix.list.length === 3 && mix.list.find((x) => x.name === 'zoom.safetensors').strength === -6])

console.log('=== LoRA 合并测试 ===')
let fail = 0
for (const [n, p] of ok) { console.log((p ? '\u2705 ' : '\u274c ') + n); if (!p) fail++ }
console.log(fail ? ('失败 ' + fail) : '全部通过')
process.exit(fail ? 1 : 0)
