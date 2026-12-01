process.env.DSH_HOME = 'C:/Users/Ranmi/.dsh'
const { loadConfig } = await import('./lib/config.js')
const { generate } = await import('./lib/draw.js')
const cfg = loadConfig()
cfg.draw.nsfw = false; cfg.draw.combo = ''
const p = '全身像, 一位穿银白长裙的女性站在园林中，手持油纸伞，梨花飘落，暮色冷调光影，photorealistic, detailed skin'
const t0 = Date.now()
const r = await generate(cfg, p, {})
console.log(r.ok ? ('正常版双段2560: ' + Math.round((Date.now()-t0)/1000) + 's  ' + r.canvas?.width + 'x' + r.canvas?.height) : ('失败: ' + String(r.error).slice(0,300)))
if (r.ok) console.log('路径:', r.path)