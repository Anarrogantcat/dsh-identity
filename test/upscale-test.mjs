/** 放大工具测试：尺寸解析和等比缩放（不连 ComfyUI） */
import { parseLongEdge, fitLongEdge, DEFAULT_LONG_EDGE } from '../lib/upscale.js'

const ok = []

// 1) 默认 2K
ok.push(['默认 2048', DEFAULT_LONG_EDGE === 2048 && parseLongEdge('') === 2048])
ok.push(['写 2k 就是 2048', parseLongEdge('2k') === 2048])
ok.push(['写 4k 就是 4096', parseLongEdge('4k') === 4096])
ok.push(['直接给像素数', parseLongEdge('1536') === 1536])
ok.push(['写 2K 大小写都行', parseLongEdge('2K') === 2048])
ok.push(['乱七八糟的回落默认', parseLongEdge('糊了') === 2048])
ok.push(['太小会被抬到 512', parseLongEdge('100') === 512])
ok.push(['太大被压到 8192', parseLongEdge('99k') === 8192])

// 2) 等比缩放
// 4x 之后只做「缩」，比目标小的原样返回（4x 已经放过一次，不需要再插值放大）
const a = fitLongEdge(768, 1024, 2048)
ok.push(['比目标小的不缩放', a.width === 768 && a.height === 1024 && a.scaled === false])
const b = fitLongEdge(3072, 2048, 2048)
ok.push(['横图缩到长边 2048', b.width === 2048 && b.height === 1365])
const c = fitLongEdge(3072, 4096, 2048)
ok.push(['4x 原图缩回 2K 等比', c.width === 1536 && c.height === 2048])
const d = fitLongEdge(2048, 2048, 2048)
ok.push(['1:1 且等于目标时不动', d.width === 2048 && d.height === 2048 && d.scaled === false])
const e = fitLongEdge(512, 512, 2048)
ok.push(['小图不放大（避免糊）', e.width === 512 && e.height === 512 && e.scaled === false])
const f = fitLongEdge(0, 0, 2048)
ok.push(['零尺寸不炸', f.width === 0 && f.height === 0 && f.scaled === false])

console.log('=== 放大工具测试 ===')
let fail = 0
for (const [n, p] of ok) { console.log((p ? '\u2705 ' : '\u274c ') + n); if (!p) fail++ }
console.log(fail ? ('失败 ' + fail) : '全部通过')
process.exit(fail ? 1 : 0)
