/** 风格闸测试：没带风格词就得先问，别闷头用默认画 */
import { rmSync } from 'node:fs'
process.env.DSH_HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-test-stylegate'
try { rmSync(process.env.DSH_HOME, { recursive: true, force: true }) } catch {}

const base = new URL('../', import.meta.url).href
const { styleGate } = await import(base + 'lib/draw.js')

const ok = []
const cfg = { draw: { style: '' } }            // 面板没设默认风格
const cfgDefault = { draw: { style: 'anime' } } // 面板设了默认

// 1) 光给描述、没风格词 → 拦下来问
const r1 = styleGate(cfg, '画个猫')
ok.push(['没风格词就拦', r1.block === true])
ok.push(['拦的时候给出候选风格', Array.isArray(r1.styles) && r1.styles.length > 0])

// 2) 句子里带风格词 → 放行
ok.push(['句子里带风格词放行', styleGate(cfg, '画个像素风的猫').block === false])
ok.push(['带「写实」也放行', styleGate(cfg, '画个写实的猫').block === false])

// 3) 显式传了风格 → 放行
ok.push(['参数里给了风格放行', styleGate(cfg, '画个猫', { style: 'watercolor' }).block === false])

// 4) 面板设了默认风格 → 放行（用户自己定过）
ok.push(['面板有默认风格放行', styleGate(cfgDefault, '画个猫').block === false])

// 5) 用户放手（随便/默认/你定）→ 直接用默认，不再问
for (const w of ['画个猫，随便', '画个猫 你定', '画个猫，默认风格', '画个猫 看着办']) {
  ok.push(['放手词「' + w + '」直接画', styleGate(cfg, w).block === false])
}

// 6) 开关关掉 → 全放行
ok.push(['设成 false 就不问', styleGate({ draw: { style: '', askStyleWhenMissing: false } }, '画个猫').block === false])

console.log('=== 风格闸测试 ===')
let fail = 0
for (const [n, p] of ok) { console.log((p ? '\u2705 ' : '\u274c ') + n); if (!p) fail++ }
console.log(fail ? ('失败 ' + fail) : '全部通过')
process.exit(fail ? 1 : 0)
