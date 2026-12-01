process.env.DSH_HOME = 'C:/Users/Ranmi/.dsh'
const fs = await import('node:fs')
const { loadConfig } = await import('./lib/config.js')
const { generate } = await import('./lib/draw.js')
const cfg = loadConfig()
cfg.draw.nsfw = true; cfg.draw.combo = ''
const t0 = Date.now()
const r = await generate(cfg, '一位女性站在窗边，柔光，photorealistic', { width: 768, height: 1024 })
if (!r.ok) console.log('失败:', String(r.error).slice(0,200))
else {
  const b = fs.readFileSync(r.path)
  let w = 0, h = 0
  if (b.slice(1,4).toString() === 'PNG') { w = b.readUInt32BE(16); h = b.readUInt32BE(20) }
  console.log('耗时 ' + Math.round((Date.now()-t0)/1000) + 's')
  console.log('张数 ' + (r.paths||[]).length + '，真实尺寸 ' + w + 'x' + h)
  console.log('路径 ' + r.path)
}