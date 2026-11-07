/**
 * 主动搭话：先过闸再开口。
 *
 * 只剩一条规矩：**说不出具体的事就不说**。
 * 没有骨架句、没有模板池、没有「先给范文再让模型改写」——
 * 那种流程跑久了必然变成「有人吗？没啥事」，比沉默更像机器。
 *
 * 模型调用统一走 lib/speak.js（健康检查、空输出、拒答、熔断都在那里一份）。
 */
import { speak, speakHealthy, lastSpeakWhy, resetSpeakHealth } from './speak.js'
import { kernelSummary } from './identity.js'
import { speakPrompt } from './speech.js'
import { durableLines } from './traits.js'

/** 这个群最近是不是真的在聊：近 N 分钟至少 m 条入站，有才允许拿「想搭一句」当理由 */
export function groupActive(events = [], now = Date.now(), { windowMin = 60, min = 3 } = {}) {
  const cut = now - Math.max(1, Number(windowMin) || 60) * 60000
  let n = 0
  for (const e of events) {
    if (!e || e.origin !== 'inbound') continue
    if ((Date.parse(e.at ?? '') || 0) >= cut) n += 1
    if (n >= (Number(min) || 3)) return true
  }
  return false
}

/** 刚有人说话就别插嘴 */
export function tooSoonAfterInbound(lastInboundAt, now = Date.now(), quietSeconds = 60) {
  const t = typeof lastInboundAt === 'number' ? lastInboundAt : new Date(lastInboundAt ?? 0).getTime()
  if (!t || Number.isNaN(t)) return false
  const wait = Math.max(0, Number(quietSeconds) || 0) * 1000
  return now - t < wait
}

/** 模型健康 / 熔断状态（统一在 speak.js，这里只对外暴露读数） */
export function llmHealthy() { return speakHealthy() }
export function llmReset() { resetSpeakHealth() }
export function proactiveLastWhy() { return lastSpeakWhy() }

/** 时段 + 记忆提示（记忆条目仅取一句，不含敏感信息） */
export function memoryHintOf(items = []) {
  for (const it of items) {
    const t = String(it.text ?? '').trim()
    if (t.length >= 6 && t.length <= 40 && !/密码|密钥|身份证|卡号|手机号/.test(t)) return t
  }
  return ''
}

function selfKernel(maxChars = 250) {
  try {
    const k = '你的内核：' + kernelSummary(maxChars)
    const d = durableLines({ limit: 2, maxChars: 100 })
    return d ? k + '；稳定习惯：' + d : k
  } catch {
    return ''
  }
}

/** 纯模型模式：直接让模型从情境写一句 */
export async function buildWithLlm(cfg, llm, opts = {}) {
  const prov = cfg?.proactive?.llmProvider
  const model = cfg?.proactive?.llmModel
  if (!prov || !model) return null
  const prompt = speakPrompt({ self: selfKernel(300), reason: opts.reason, topicHint: opts.topicHint, memoryHint: opts.memoryHint, maxChars: 30 })
  const r = await speak({ llm, provider: prov, model, prompt, maxTokens: 400, kind: 'proactive' })
  return r.ok ? { text: r.text, source: 'llm' } : null
}

/** 混合模式：同一套情境直出；说不出就安静，不回落到任何模板 */
export async function buildHybrid(cfg, llm, opts = {}) {
  const pc = cfg?.proactive ?? {}
  if (pc.mode !== 'hybrid' && pc.mode !== 'llm') return null
  if (pc.llmOnlyWithMemory !== false && !opts.memoryHint) return null
  if (!pc.llmProvider || !pc.llmModel) return null
  const prompt = speakPrompt({ self: selfKernel(250), reason: opts.reason, topicHint: opts.topicHint, memoryHint: opts.memoryHint })
  const r = await speak({ llm, provider: pc.llmProvider, model: pc.llmModel, prompt, maxTokens: 400, kind: 'proactive' })
  return r.ok ? { text: r.text, source: 'hybrid' } : null
}
