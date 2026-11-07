/**
 * 调模型只有这一个函数：健康检查、调用、空输出、拒答、失败熔断、原因记录。
 * 主动开口和其他 LLM 调用都走这里——以前每处各写一套，失败处理必然漂移。
 */
import { collectStream } from './llmtext.js'

const HEALTH = { fail: 0, until: 0, maxFail: 3, coolMs: 5 * 60000 }
let lastWhy = ''

export function lastSpeakWhy() { return lastWhy }
export function speakHealthy(now = Date.now()) { return now >= HEALTH.until }
export function resetSpeakHealth() { HEALTH.fail = 0; HEALTH.until = 0; lastWhy = '' }

function bump() {
  HEALTH.fail += 1
  if (HEALTH.fail >= HEALTH.maxFail) {
    lastWhy = 'breaker-open'
    HEALTH.until = Date.now() + HEALTH.coolMs
    HEALTH.fail = 0
  }
}

/**
 * 返回 { ok, text } 或 { ok:false, reason }。
 * 不返回模板、不返回兜底句：说不出就是不说。
 */
export async function speak({ llm, provider, model, prompt, maxTokens = 400, kind = 'speak' } = {}) {
  if (!llm?.stream || !provider || !model) { lastWhy = 'no-llm'; return { ok: false, reason: 'no-llm' } }
  if (!speakHealthy()) { lastWhy = 'breaker'; return { ok: false, reason: 'breaker' } }
  let raw = ''
  try {
    const r = await collectStream(llm, { provider, model, prompt, maxTokens, kind })
    raw = String(r?.text ?? '')
  } catch (err) {
    lastWhy = 'throw:' + String(err?.message || err).slice(0, 60)
    bump()
    return { ok: false, reason: 'throw', error: lastWhy }
  }
  const text = raw.trim().split('\n')[0].trim()
  if (!text) { lastWhy = 'empty'; bump(); return { ok: false, reason: 'empty' } }
  if (/^no[.!。！]?$/i.test(text)) { lastWhy = 'declined'; return { ok: false, reason: 'declined' } }
  HEALTH.fail = 0
  return { ok: true, text: text.slice(0, 120) }
}
