import { parseBodyWords, describeAutoBody } from '../lib/bodywords.js'
const ok = []
const t = (name, cond) => ok.push([name, !!cond])

t('巨乳 → 胸 +0.8', (() => { const r = parseBodyWords('巨乳少女'); return r.loras.length === 1 && r.loras[0].name === 'BreastSlider-KREA2-v2.safetensors' && r.loras[0].strength === 0.8 })())
t('平胸 → 胸 -0.6', (() => { const r = parseBodyWords('平胸女孩'); return r.loras.length === 1 && r.loras[0].strength === -0.6 })())
t('瘦 → 体型 -0.45', (() => { const r = parseBodyWords('a slim woman'); return r.loras.length === 1 && r.loras[0].strength === -0.45 })())
t('翘臀 → 臀 +0.7', (() => { const r = parseBodyWords('翘臀姿态'); return r.loras.length === 1 && r.loras[0].strength === 0.7 })())
t('湿身 → 湿度 +0.6', (() => { const r = parseBodyWords('湿身人像'); return r.loras.length === 1 && r.loras[0].strength === 0.6 })())
t('普通词 → 空', parseBodyWords('a woman in a red coat, snow').loras.length === 0)
t('空串 → 空', parseBodyWords('').loras.length === 0)
t('一维只出一条', (() => { const r = parseBodyWords('巨乳又平胸'); return r.loras.length === 1 && r.loras[0].strength === 0.8 })())
t('手动指定同维让路', (() => { const r = parseBodyWords('巨乳', { skip: ['BreastSlider-KREA2-v2'] }); return r.loras.length === 0 })())
t('手动指定带扩展名也认', (() => { const r = parseBodyWords('巨乳', { skip: ['BreastSlider-KREA2-v2.safetensors'] }); return r.loras.length === 0 })())
t('多维度一起出', (() => { const r = parseBodyWords('巨乳、翘臀、湿身'); return r.loras.length === 3 })())
t('描述文案', (() => { const r = parseBodyWords('巨乳'); return describeAutoBody(r.matched).includes('胸 +0.8') })())
let fail = 0
for (const [n, c] of ok) { console.log((c ? '✅' : '❌') + ' ' + n); if (!c) fail++ }
process.exit(fail ? 1 : 0)