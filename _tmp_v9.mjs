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
  const w = b.slice(1,4).toString() === 'PNG' ? b.readUInt32BE(16) : 0
  const h = b.slice(1,4).toString() === 'PNG' ? b.readUInt32BE(20) : 0
  console.log('耗时 ' + Math.round((Date.now()-t0)/1000) + 's | 张数 ' + (r.paths||[]).length + ' | 真实尺寸 ' + w + 'x' + h)
  console.log('路径 ' + r.path)
}