/**
 * 看图：本地图片 → 宿主 attachments 的 ImageAttachmentRef → 多模态请求。
 *
 * 坑：ImageBlock 里的 attachment 必须是宿主 attachments 服务保存过的引用（带 attachmentId），
 *     直接把本地路径或 base64 塞进去，适配器拿不到图。
 */
import { readFileSync, existsSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { callModel, imageBlocks } from './llmtext.js'

let attachmentsRef = null

/** 插件启动时把宿主 attachments 服务接进来 */
export function setAttachments(service) {
  attachmentsRef = service || null
}

export function getAttachments() {
  return attachmentsRef
}

const MEDIA = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

export function mediaTypeOf(file) {
  return MEDIA[String(extname(file || '')).toLowerCase()] || 'image/png'
}

/** 本地图片或 http(s) 图片存成宿主 attachment，拿到引用；没有附件服务返回 null */
export async function toImageRef(filePath, logger = null) {
  const a = attachmentsRef
  if (!a || typeof a.saveImage !== 'function') return null
  const p = String(filePath || '')
  if (!p) return null
  try {
    let data
    let mediaType
    let name
    if (/^https?:\/\//i.test(p)) {
      const res = await fetch(p, { signal: AbortSignal.timeout(20000) })
      if (!res.ok) return null
      const buf = Buffer.from(await res.arrayBuffer())
      data = buf
      const ct = String(res.headers.get('content-type') || '')
      mediaType = MEDIA['.' + ct.split('/').pop()?.toLowerCase()] || 'image/png'
      name = (p.split('/').pop() || 'remote-image').slice(0, 60)
    } else {
      if (!existsSync(p)) return null
      data = readFileSync(p)
      mediaType = mediaTypeOf(p)
      name = basename(p)
    }
    const ref = await a.saveImage({ data, mediaType, name })
    return ref || null
  } catch (err) {
    logger?.warn?.('[qqbot-refine] 图片存进附件服务失败: ' + ((err && err.message) || err))
    return null
  }
}

/** 把宿主的 ImageAttachmentRef 读回字节（校验过再给模型） */
export async function readStoredImage(ref) {
  const a = attachmentsRef
  if (!a || typeof a.readImage !== 'function' || !ref) return null
  try {
    const stored = await a.readImage(ref)
    return stored?.data ? stored : null
  } catch {
    return null
  }
}

const DEFAULT_VISION_PROMPT = [
  '用中文简明描述这张图。要交代：主体是谁/是什么、在做什么、场景和环境、画面风格、能看到的关键文字。',
  '看不清或不确定的地方直接说看不清，不要编造。',
].join('\n')

/**
 * 看图说话。
 * @returns {Promise<{ok:boolean, text:string, error:string, code:string}>}
 */
export async function describeImage(llm, opts = {}) {
  const { cfg, provider, model, prompt, filePath, ref, maxTokens = 4000, system, logger = console } = opts
  if (!llm || typeof llm.stream !== 'function') return { ok: false, code: 'no_llm', text: '', error: '没有可用模型' }
  let imageRef = ref || null
  if (!imageRef && filePath) imageRef = await toImageRef(filePath, logger)
  if (!imageRef) {
    return { ok: false, code: 'no_attachment', text: '', error: '图没法送进模型：缺附件服务或文件读不到' }
  }
  const routed = {
    provider: String(provider || cfg?.integration?.llmProvider || ''),
    model: String(model || cfg?.integration?.llmModel || ''),
  }
  const r = await callModel(llm, {
    ...routed,
    system: system || '你是个看图的助手。',
    messages: [{ role: 'user', content: imageBlocks([imageRef], prompt || DEFAULT_VISION_PROMPT) }],
    maxTokens,
    temperature: 0.2,
    // 思考强度保持 high（慢一点但看得更细）；预算按 high 的量给，否则思考把 token 吃光、正文为空
    reasoningEffort: 'high',
    timeoutMs: 150000,
    kind: 'vision',
  })
  if (!r.text) return { ok: false, code: 'empty', text: '', error: '模型没给出描述（' + (r.finish || '空') + '）' }
  return { ok: true, code: 'ok', text: r.text, error: '' }
}
