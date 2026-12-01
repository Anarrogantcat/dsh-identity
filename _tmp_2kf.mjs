process.env.DSH_HOME = 'C:/Users/Ranmi/.dsh'
const { loadConfig } = await import('./lib/config.js')
const { generate } = await import('./lib/draw.js')
const cfg = loadConfig()
cfg.draw.nsfw = true; cfg.draw.combo = ''
const p = '半身像, a young woman sitting on a bed, nude, hotel room at night, warm lamp light, natural skin texture, photorealistic'
const t0 = Date.now()
const r = await generate(cfg, p, {})
console.log(r.ok ? ('成功 ' + Math.round((Date.now()-t0)/1000) + 's  ' + r.canvas?.width + 'x' + r.canvas?.height) : ('失败: ' + String(r.error).slice(0,250)))
if (r.ok) console.log('路径:', r.path)