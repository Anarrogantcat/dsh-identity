/**
 * 主动搭话（内置版，替代 dsh-speak-up）
 *
 * 与 speak-up 的区别：它自己发消息，会绕过闸门；我们这套**先过闸**再开口。
 * 一条新规矩（2026-11-02）：**不会说就不说**。模板只当模型改写的骨架，
 * 绝不直接发出去——群里冒出「还没睡？我陪你一会儿」这种通用句，比不说话更假。
 *
 * 触发前提（全部满足才开口）：
 *   白名单群 · 非闭麦 · 非免打扰 · 群静默 ≥ silentMinutes
 *   · 距上次主动 ≥ minGapMinutes · 当日未超 dailyPerGroup
 *   · 模型可用（没配模型 / 连续失败冷却中 → 安静）
 */
import { collectStream } from './llmtext.js'
import { kernelSummary } from './identity.js'
import { durableLines } from './traits.js'

/** 智能版：调宿主 llm（配置了 provider/model 才会用） */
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

export async function buildWithLlm(cfg, llm, opts = {}) {
  const prov = cfg?.proactive?.llmProvider
  const model = cfg?.proactive?.llmModel
  if (!prov || !model || !llm?.stream) return null
  let self = ''
  try { self = '你的内核：' + kernelSummary(300) + (durableLines({ limit: 2, maxChars: 100 }) ? ('；稳定习惯：' + durableLines({ limit: 2, maxChars: 100 })) : '') } catch { /* ignore */ }
  const prompt = [
    '你在一个 QQ 群里，话题刚停下来。你不是客服，是群里的人：因为下面这个理由，才顺口插一句。像人一样短、口语，别超过 30 字，不要 @ 所有人，不要提自己是 AI。',
    self,
    opts.reason ? '开口的理由：' + opts.reason : '',
    opts.memoryHint ? `可以顺口问一句：${opts.memoryHint}` : '',
    '只输出这句话本身。想用声音说就只输出 [[voice: 这句话]]（不常用；不想用就别写标记）。',
  ].filter(Boolean).join('\n')
  try {
    let out = ''
    try {
    const rr = await collectStream(llm, { provider: prov, model, prompt, maxTokens: 400 })
    out = rr.text
  } catch { /* ignore */ }
    const text = String(out).trim().split('\n')[0].slice(0, 60)
    if (text.length < 2) return null
    return { text, source: 'llm' }
  } catch {
    return null
  }
}

/** 时段 + 记忆提示（记忆条目仅取一句，不含敏感信息） */
export function memoryHintOf(items = []) {
  for (const it of items) {
    const t = String(it.text ?? '').trim()
    if (t.length >= 6 && t.length <= 40 && !/密码|密钥|身份证|卡号|手机号/.test(t)) return t
  }
  return ''
}

/** 连续失败降级：3 次失败后 30 分钟内只用模板 */
const llmHealth = { fail: 0, until: 0 }
let lastWhy = ''
export function proactiveLastWhy() { return lastWhy }

export function llmHealthy() {
  return Date.now() >= llmHealth.until
}
function llmFail() {
  llmHealth.fail += 1
  if (llmHealth.fail >= 3) { lastWhy = 'breaker-open'; llmHealth.until = Date.now() + 5 * 60000; llmHealth.fail = 0 }
}
function llmOk() { llmHealth.fail = 0 }
export function llmReset() { llmHealth.fail = 0; llmHealth.until = 0 }

/**
 * 混合模式：模型把骨架句改写成自己的话。
 * 说不出来就**返回 null（安静）**，不回落到模板——模板直接发出去就是机械发言。
 */
export async function buildHybrid(cfg, llm, opts = {}) {
  const pc = cfg?.proactive ?? {}
  if (pc.mode !== 'hybrid' && pc.mode !== 'llm') return null
  if (!llmHealthy()) return null
  if (pc.llmOnlyWithMemory !== false && !opts.memoryHint) return null
  if (!pc.llmProvider || !pc.llmModel || !llm?.stream) return null
  const prov = pc.llmProvider
  const model = pc.llmModel

  let self2 = ''
  try { self2 = '你的内核：' + kernelSummary(250) } catch { /* ignore */ }
  // 不再给模型「原句」让它改写——那等于把模板换个说法发出去。
  // 直接给情境，让它自己决定说什么；没得说就输出 NO，她保持安静。
  const prompt = [
    '你是群里的一个普通成员，正在看大家聊天。',
    '现在你要开口了。说的必须是一件具体的事：某个人的某句话、你在想的事、你记得的某件事。',
    '长度不超过 25 字，口语，像随手打出来的一句。',
    '如果你此刻没有具体可说的，就只输出 NO。',
    self2,
    opts.reason ? '你想开口的原因：' + opts.reason : '',
    opts.topicHint ? '刚才有人在聊：' + String(opts.topicHint).slice(0, 60) : '',
    opts.memoryHint ? '你记得的事（可顺口提一句，不必强行提）：' + opts.memoryHint : '',
  ].filter(Boolean).join('\n')
  try {
    let out = ''
    try {
    const rr = await collectStream(llm, { provider: prov, model, prompt, maxTokens: 400 })
    out = rr.text
  } catch { /* ignore */ }
    let text = String(out).trim().split('\n')[0].slice(0, 60)
    if (/^no[.!。！]?$/i.test(text.trim())) { lastWhy = 'model-silent'; return null }
    if (text.length < 2) { lastWhy = 'short:' + String(out || '').length; llmFail(); return null }
    llmOk()
    return { text, source: 'hybrid' }
  } catch (err) {
    lastWhy = 'throw:' + String(err && err.message || err).slice(0, 60)
    llmFail()
    return null
  }
}


