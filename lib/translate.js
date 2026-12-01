/**
 * 中文提示词 → 英文（可选增强，翻不了就用原文）。
 *
 * 为什么要做：K2 的文本端是 Qwen，中文本来就能懂；但社区 LoRA / 风格 / 构图词
 * 全是英文训练的，英文触发更准。所以翻译是锦上添花，不是必需品。
 *
 * 原则：
 * 1. 只翻短描述（≤60 个汉字）。长描述越翻越走样，不如原样喂中文。
 * 2. 已经混了大量英文的不翻，免得来回折腾。
 * 3. 出任何问题（没额度、超时、结果不像英文）→ 原样返回中文，绝不卡住出图。
 */
import { collectStream } from './llmtext.js'

/** 这段值不值得翻：中文为主、长度适中、还没混英文 */
export function shouldTranslate(text, cfg) {
  if (cfg?.draw?.translatePrompt === false) return false
  const s = String(text ?? '').trim()
  if (!s) return false
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length
  if (cjk < 4) return false // 中文太少，翻了也没意义
  if (cjk > 60) return false // 太长，翻了会丢细节
  const asciiWords = (s.match(/[A-Za-z]{3,}/g) || []).length
  if (asciiWords > 6) return false // 已经混了大量英文
  return true
}

/**
 * 翻译提示词。返回 { text, translated, why }
 * 任何异常都退回原文，调用方不用再兜。
 */
export async function translatePrompt(llm, cfg, text, logger = console) {
  const raw = String(text ?? '').trim()
  if (!shouldTranslate(raw, cfg)) return { text: raw, translated: false, why: '不用翻' }
  if (!llm?.stream) return { text: raw, translated: false, why: '没有可用模型' }
  try {
    const routed = { provider: String(cfg?.integration?.llmProvider || ''), model: String(cfg?.integration?.llmModel || '') }
    const prompt = [
      '把下面这句中文画面描述翻成英文绘图提示词。',
      '要求：只输出英文，不要引号、不要解释；保留全部具体细节，不许增删内容；用逗号分隔的短语，不要写成句子。',
      '',
      raw.slice(0, 200),
    ].join('\n')
    const r = await collectStream(llm, { ...routed, prompt, maxTokens: 300 })
    const out = String(r?.text || '').replace(/^["'`\s]+|["'`\s]+$/g, '').trim()
    if (out.length < 4) return { text: raw, translated: false, why: '翻译结果为空' }
    if (!/[A-Za-z]{3,}/.test(out)) return { text: raw, translated: false, why: '翻译结果不像英文' }
    if (out.length > 400) return { text: raw, translated: false, why: '翻译结果过长' }
    return { text: out, translated: true, why: '' }
  } catch (e) {
    try { logger?.warn?.('[qqbot-refine] 翻译失败，改用原文：' + String(e?.message ?? e).slice(0, 80)) } catch { /* ignore */ }
    return { text: raw, translated: false, why: '翻译失败（当没饭了）' }
  }
}
