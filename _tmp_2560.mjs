process.env.DSH_HOME = 'C:/Users/Ranmi/.dsh'
const { loadConfig } = await import('./lib/config.js')
const { generate } = await import('./lib/draw.js')
const cfg = loadConfig()
cfg.draw.nsfw = true; cfg.draw.combo = ''
const p = '全身像, 一位古风女性，黑色长发，站在园林石板路上，手持油纸伞，单腿站立舞蹈，银白裙摆铺展，梨花飘落，暮色冷调光影，photorealistic, detailed skin'
const t0 = Date.now()
const r = await generate(cfg, p, { width: 1440, height: 2560 })
console.log(r.ok ? ('2560直出: 成功 ' + Math.round((Date.now()-t0)/1000) + 's  ' + r.canvas?.width + 'x' + r.canvas?.height) : ('失败: ' + String(r.error).slice(0,250)))
if (r.ok) console.log('路径:', r.path)