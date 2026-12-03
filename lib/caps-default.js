/** 默认能力注册（L4）：插件启动即注册；多入口共用同一套策略/审计 */
import { registerCapability } from './caprun.js'
import { generate as drawImage, searchSnippets } from './draw.js'
import { speakToFile } from './voice.js'
import { query as xhhQuery } from './xiaoheihe.js'
import { callTool } from './mcp.js'
import { describeImage } from './vision.js'

registerCapability({
  id: 'image.generate',
  provider: 'comfyui',
  policyKey: 'image.generate',
  cost: 0,
  timeoutMs: 300000,
  run: async ({ cfg, params = {}, logger, llm }) => {
    // size 来自确认阶段的「1K / 2K」选择
    const sizeOpts = params.size === 'small' ? { width: 768, height: 1024 } : {}
    if (params.single === true) sizeOpts.single = true
    const r = await drawImage(cfg, params.prompt, { ref: params.ref, style: params.style, combo: params.combo, llm, outSubdir: params.outSubdir, ...sizeOpts }, logger)
    return r.ok ? { ok: true, data: r } : { ok: false, code: 'draw_failed', error: r.error }
  },
})

registerCapability({
  id: 'image.understand',
  provider: 'llm',
  policyKey: 'image.understand',
  cost: 0,
  // 看图用 high 强度思考，慢；外框必须比 vision 自己的 150s 宽，否则先被这里掐断
  timeoutMs: 200000,
  run: async ({ cfg, params = {}, logger, llm }) => {
    const r = await describeImage(llm, {
      cfg, prompt: params.prompt, filePath: params.path, ref: params.ref,
      maxTokens: params.maxTokens, logger,
    })
    return r.ok ? { ok: true, data: { text: r.text } } : { ok: false, code: r.code || 'vision_failed', error: r.error }
  },
})

registerCapability({
  id: 'voice.speak',
  provider: 'tts',
  policyKey: 'voice.speak',
  cost: 0,
  timeoutMs: 90000,
  run: async ({ params = {} }) => {
    const r = await speakToFile(params.vc, params.text)
    return r.ok ? { ok: true, data: r } : { ok: false, code: 'tts_failed', error: r.error }
  },
})

registerCapability({
  id: 'link.search',
  provider: 'web',
  policyKey: 'link.search',
  cost: 0,
  timeoutMs: 20000,
  run: async ({ params = {} }) => {
    const r = await searchSnippets(params.query, params.limit ?? 2)
    return { ok: true, data: r }
  },
})

registerCapability({
  id: 'xiaoheihe.query',
  provider: 'cli',
  policyKey: 'tool.read',
  cost: 0,
  timeoutMs: 20000,
  run: async ({ params = {} }) => {
    const r = await xhhQuery(params.keyword, { timeoutMs: 15000 })
    return r.ok ? { ok: true, data: r.text } : { ok: false, code: r.code, error: r.error }
  },
})

registerCapability({
  id: 'mcp.call',
  provider: 'mcp',
  policyKey: 'tool.read',
  cost: 0,
  timeoutMs: 20000,
  run: async ({ cfg, params = {} }) => {
    const r = await callTool(cfg, params.server, params.tool, params.args ?? {})
    return r.ok ? { ok: true, data: r.text } : { ok: false, code: r.code, error: r.error }
  },
})

registerCapability({
  id: 'media.send',
  provider: 'channel',
  policyKey: 'media.send',
  cost: 0,
  timeoutMs: 30000,
  run: async ({ params = {} }) => {
    const { bot, target, localPath, url, kind } = params
    if (!bot || !target) return { ok: false, code: 'no_sender', error: '缺少通道发送器' }
    try {
      if (kind === 'file' && typeof bot.sendFile === 'function') await bot.sendFile(target, { localPath })
      else if (kind === 'video' && typeof bot.sendVideo === 'function') await bot.sendVideo(target, { localPath })
      else await bot.sendImage(target, localPath ? { localPath } : { url })
      return { ok: true, data: { sent: true } }
    } catch (err) { return { ok: false, code: 'send_failed', error: String(err?.message ?? err).slice(0, 160) } }
  },
})

registerCapability({
  id: 'desktop.act',
  provider: 'host',
  policyKey: 'device.act',
  cost: 0,
  timeoutMs: 60000,
  run: async ({ params = {} }) => {
    const ex = params.execute
    if (typeof ex !== 'function') return { ok: false, code: 'no_executor', error: '没有宿主执行器' }
    try {
      const r = await ex(params.action)
      return r && r.ok !== false ? { ok: true, data: r } : { ok: false, code: 'desktop_failed', error: r?.error ?? '执行失败' }
    } catch (err) { return { ok: false, code: 'desktop_failed', error: String(err?.message ?? err) } }
  },
})
