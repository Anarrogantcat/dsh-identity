/**
 * 宿主 llm.stream 的调用封装
 *
 * 关键点（踩过的坑）：
 *  · messages.content 必须是 ContentBlock[]（[{type:'text',text}]），传字符串模型会收到空内容
 *  · chunk 是判别联合：text-delta / reasoning-delta / tool-call-delta / block-end / finish / usage
 *    finish.reason 是对象 {kind:'stop'|'tool-calls'|...}，不是字符串
 *  · 图片走 attachments 服务换成 ImageAttachmentRef，再把 {type:'image', attachment} 塞进 content
 *  · 宿主没有 responseFormat；要结构化就定义一个只发出结果的工具，从 tool-call 的参数里取 JSON
 */
import { logModel } from './diaglog.js'

// 思考强度：所有调用统一的默认值，由配置 integration.reasoningEffort 驱动（默认 high）。
// 想改就走面板，不要在各调用点各写一套。
const EFFORTS = ['none', 'low', 'medium', 'high', 'minimal']
let defaultReasoningEffort = 'high'

export function setDefaultReasoningEffort(value) {
  const v = String(value ?? '').trim().toLowerCase()
  if (EFFORTS.includes(v)) defaultReasoningEffort = v
  return defaultReasoningEffort
}

export function getDefaultReasoningEffort() {
  return defaultReasoningEffort
}

export function textBlocks(text) {
  return [{ type: 'text', text: String(text ?? '') }]
}

/** 图文混合内容块：图片在前，提示词在后 */
export function imageBlocks(refs, text) {
  const out = (Array.isArray(refs) ? refs : [refs]).filter(Boolean).map((attachment) => ({ type: 'image', attachment }))
  if (text) out.push({ type: 'text', text: String(text) })
  return out
}

function tokensOf(usage) {
  if (!usage || typeof usage !== 'object') return 0
  const n = Number(usage.totalTokens ?? usage.total_tokens ?? 0)
  if (n > 0) return n
  return Number(usage.inputTokens ?? usage.prompt_tokens ?? 0) + Number(usage.outputTokens ?? usage.completion_tokens ?? 0)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 便宜模型被打回「Service is too busy」时，等一下再试一次，比直接当失败便宜 */
function isBusy(finish) {
  const s = String(finish || '')
  if (!s) return false
  if (!/error/i.test(s)) return false
  return /busy|rate|too many|429|503|overload/i.test(s)
}

/** finish.reason 是对象，取 kind 当字符串用；失败时把 failure.message 一起带上，否则分不清 busy 还是别的错 */
function finishKind(reason) {
  if (!reason) return ''
  if (typeof reason === 'string') return reason
  const kind = typeof reason.kind === 'string' ? reason.kind : ''
  const code = reason && reason.failure && typeof reason.failure.code === 'string' ? reason.failure.code : ''
  const msg = reason && reason.failure && typeof reason.failure.message === 'string' ? reason.failure.message : ''
  const detail = [code, msg].filter(Boolean).join(' ')
  if (kind && detail) return kind + ': ' + detail
  if (kind) return kind
  if (detail) return detail
  try { return JSON.stringify(reason) } catch { return '' }
}

/**
 * 一次完整的模型调用。支持多轮、工具、图片。
 * @returns {Promise<{text:string, reasoning:string, toolCalls:Array<{id:string,name:string,arguments:string}>, finish:string, finishReason:any, usage:any}>}
 */
export async function callModel(llm, opts = {}) {
  const {
    provider, model, prompt, messages, system, tools, toolHistory,
    maxTokens = 400, temperature = 0, reasoningEffort = defaultReasoningEffort,
    stop, timeoutMs = 60000, attempts = 2,
  } = opts

  const started = Date.now()
  const localController = timeoutMs > 0 && typeof AbortController !== 'undefined' ? new AbortController() : null
  if (localController) setTimeout(() => { try { localController.abort() } catch { /* ignore */ } }, timeoutMs)
  const signal = opts.signal || localController?.signal

  const req = {
    provider,
    model,
    messages: Array.isArray(messages) && messages.length ? messages : [{ role: 'user', content: textBlocks(prompt) }],
    maxTokens,
    temperature,
  }
  if (system) req.system = String(system)
  if (reasoningEffort) req.reasoningEffort = reasoningEffort
  if (Array.isArray(tools) && tools.length) req.tools = tools
  if (toolHistory) req.toolHistory = toolHistory
  if (Array.isArray(stop) && stop.length) req.stop = stop
  if (signal) req.signal = signal

  const attempt = async () => {
    const texts = []
    const reasons = []
    let finishReason = null
    let usage = null
    // 工具调用按 index 拼：name 可能只在第一帧，arguments 是流式增量
    const calls = new Map()
    const touch = (index, id) => {
      const key = index ?? id ?? calls.size
      if (!calls.has(key)) calls.set(key, { id: String(id ?? ''), name: '', arguments: '' })
      return calls.get(key)
    }
    for await (const c of llm.stream(req)) {
      if (!c) continue
      const type = c.type
      if (type === 'text-delta') { if (typeof c.text === 'string') texts.push(c.text); continue }
      if (type === 'reasoning-delta') { if (typeof c.text === 'string') reasons.push(c.text); continue }
      if (type === 'tool-call-delta') {
        const slot = touch(c.index, c.id)
        if (c.id) slot.id = String(c.id)
        if (c.name) slot.name = String(c.name)
        if (typeof c.argumentsDelta === 'string') slot.arguments += c.argumentsDelta
        continue
      }
      if (type === 'block-end') {
        const b = c.block
        if (b && b.type === 'tool-call') {
          const slot = touch(c.index, b.id)
          slot.id = String(b.id ?? slot.id)
          slot.name = String(b.name ?? slot.name)
          slot.arguments = String(b.arguments ?? slot.arguments)
        }
        continue
      }
      if (type === 'finish') { finishReason = c.reason ?? null; continue }
      if (type === 'usage') { usage = c.usage || null; continue }
      if (!type) {
        // 兼容旧宿主：直接给 text/delta 字段
        if (typeof c.text === 'string') texts.push(c.text)
        else if (typeof c.delta === 'string') texts.push(c.delta)
      }
    }
    const toolCalls = [...calls.values()].filter((x) => x.name)
    return { text: texts.join('').trim(), reasoning: reasons.join('').trim(), toolCalls, finish: finishKind(finishReason), finishReason, usage }
  }

  let res = { text: '', reasoning: '', toolCalls: [], finish: '', finishReason: null, usage: null }
  let used = 0
  let bumped = 0
  const budget = Math.max(1, attempts)
  for (let i = 0; i < budget; i++) {
    used += 1
    try {
      res = await attempt()
    } catch (err) {
      try { logModel({ kind: opts?.kind || 'text', provider, model, ms: Date.now() - started, tokens: 0, ok: false, error: (err && err.message) || String(err), attempts: used }) } catch { /* ignore */ }
      throw err
    }
    // 有正文或有工具调用都算拿到了结果
    if (res.text || res.toolCalls.length) break
    // 推理模型的思考过程也占输出 token：预算被思考吃光时正文就是空的。
    // 这种情况不是模型失败，翻倍预算再来一次（只加一次，封顶 4000），别让小预算把功能静默废掉。
    if (!bumped && /max-tokens/i.test(String(res.finish)) && Number(req.maxTokens) < 8000) {
      bumped += 1
      req.maxTokens = Math.min(4000, Math.max(1200, Math.floor(Number(req.maxTokens) * 2.5)))
      used -= 1
      i -= 1
      continue
    }
    if (/UNSUPPORTED_REASONING_EFFORT/i.test(String(res.finish)) && req.reasoningEffort) {
      delete req.reasoningEffort
      continue
    }
    if (!isBusy(res.finish) || i >= budget - 1) break
    await sleep(700)
  }

  const badFinish = /^(error|aborted)\b/.test(String(res.finish)) || /max-tokens/i.test(String(res.finish))
  const ok = (!!res.text || res.toolCalls.length > 0) && !badFinish
  try {
    logModel({
      kind: opts?.kind || 'text', provider, model, effort: req.reasoningEffort || '(none)', ms: Date.now() - started,
      tokens: tokensOf(res.usage), ok, attempts: used,
      error: ok ? '' : ('finish=' + (res.finish || 'none') + (res.text ? '' : ' 无正文')),
    })
  } catch { /* ignore */ }
  return res
}

/** 兼容旧调用：只要文本 */
export async function collectStream(llm, opts) {
  const r = await callModel(llm, opts)
  return { text: r.text, finish: r.finish, usage: r.usage, reasoning: r.reasoning, toolCalls: r.toolCalls }
}

/**
 * 结构化输出：宿主没有 responseFormat，用「只发出结果的工具」逼模型按 schema 出参数。
 * @returns {Promise<{ok:boolean, data:any, text:string, finish:string}>}
 */
export async function chatJson(llm, opts = {}) {
  const { schema, toolName = 'emit_result', prompt, system, ...rest } = opts
  const tools = [{
    name: toolName,
    description: '把最终结果按给定结构 emit 出来。只调用它，不要输出别的。',
    parameters: schema || { type: 'object', additionalProperties: true },
  }]
  const r = await callModel(llm, { ...rest, prompt, system, tools, kind: rest.kind || 'json' })
  const call = r.toolCalls.find((x) => x.name === toolName) || r.toolCalls[0]
  if (!call) {
    // 模型没走工具就把正文当 JSON 再试一次解析
    const parsed = tryParseJson(r.text)
    return { ok: parsed !== undefined, data: parsed, text: r.text, finish: r.finish }
  }
  const data = tryParseJson(call.arguments)
  return { ok: data !== undefined, data, text: r.text, finish: r.finish }
}

function shortJson(value, max = 4000) {
  let s = ''
  try { s = typeof value === 'string' ? value : JSON.stringify(value) } catch { s = String(value) }
  s = String(s ?? '')
  return s.length > max ? s.slice(0, max) + '…（截断）' : s
}

/**
 * 工具调用循环：模型要什么工具就执行什么，把结果回给它，直到它给出最终答案。
 * @param {object} opts tools=[{name,description,parameters}] executor=(name,args)=>{...}
 * @returns {Promise<{text:string, calls:Array, rounds:number, exhausted?:boolean}>}
 */
export async function chatWithTools(llm, opts = {}) {
  const { prompt, tools = [], executor, maxRounds = 4, system, ...rest } = opts
  if (typeof executor !== 'function') throw new Error('chatWithTools 需要 executor')
  const messages = Array.isArray(opts.messages) && opts.messages.length
    ? opts.messages.slice()
    : [{ role: 'user', content: textBlocks(prompt) }]
  const calls = []
  let last = { text: '', toolCalls: [], finish: '' }
  for (let round = 0; round < Math.max(1, maxRounds); round++) {
    const r = await callModel(llm, { ...rest, system, tools, messages, kind: rest.kind || 'tools' })
    last = r
    if (!r.toolCalls.length) return { ...r, calls, rounds: round + 1 }
    for (const call of r.toolCalls) {
      let result
      let isError = false
      try {
        const args = tryParseJson(call.arguments)
        result = await executor(call.name, args === undefined ? {} : args, call)
      } catch (err) {
        isError = true
        result = { error: String((err && err.message) || err) }
      }
      calls.push({ name: call.name, arguments: call.arguments, result, isError })
      messages.push({
        role: 'user',
        content: textBlocks('调用工具 ' + call.name + ' 的结果' + (isError ? '（失败）' : '') + '：' + shortJson(result)),
      })
    }
  }
  return { ...last, calls, rounds: maxRounds, exhausted: true }
}

/** 从模型输出里捞 JSON：直接解析、去掉代码围栏、截取首尾括号都试一遍 */
export function tryParseJson(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return undefined
  const tries = [s]
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) tries.push(fenced[1].trim())
  const first = s.search(/[[{]/)
  if (first >= 0) {
    const lastBrace = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'))
    if (lastBrace > first) tries.push(s.slice(first, lastBrace + 1))
  }
  for (const t of tries) {
    try { return JSON.parse(t) } catch { /* next */ }
  }
  return undefined
}
