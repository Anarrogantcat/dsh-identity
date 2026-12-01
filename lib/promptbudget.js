/**
 * 提示词预算：按架构估 token，超了就按逗号从尾部裁，并**说清丢了什么**。
 *
 * 为什么需要：SD1.5 的 CLIP 只有 77 token，超了 ComfyUI 不报错、直接把后半截丢掉。
 * 提示词写得很详细的时候，用户以为生效了，其实一半没进模型。
 * Krea2 / Z-Image 用的是 qwen 系文本编码器，能吃的长得多，只留一个宽容的天花板防离谱。
 */

/** 各架构的 token 预算：sd15 留 2 个余量给起始/结束符 */
export const PROMPT_LIMITS = { sd15: 75, zimage: 400, krea2: 400 }

/** 粗估 token：CJK 字约 1.7，英文词约 1.3，其它符号按 1 个算 */
export function estimateTokens(text) {
  const s = String(text ?? '')
  if (!s) return 0
  const cjk = (s.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g) || []).length
  const rest = s.replace(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g, ' ')
  const words = (rest.match(/[A-Za-z0-9_][A-Za-z0-9_'.:-]*/g) || []).length
  const syms = (rest.match(/[^\sA-Za-z0-9]/g) || []).length
  return Math.round(cjk * 1.7 + words * 1.3 + syms)
}

/**
 * 裁到预算内。
 * 返回 { text, dropped, est, limit, trimmed }：
 *   dropped 是被裁掉的片段（原样），调用方该把它告诉用户，别静默吞掉。
 */
export function trimPrompt(text, arch = 'sd15') {
  const limit = PROMPT_LIMITS[arch] ?? PROMPT_LIMITS.sd15
  const segs = String(text ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const est = estimateTokens(segs.join(', '))
  if (est <= limit) return { text: segs.join(', '), dropped: [], est, limit, trimmed: false }
  const kept = []
  const dropped = []
  let acc = 0
  let overflow = false
  for (const s of segs) {
    const t = estimateTokens(s) + 1 // +1 算逗号分隔
    if (overflow || acc + t > limit) {
      overflow = true
      dropped.push(s)
      continue
    }
    kept.push(s)
    acc += t
  }
  return { text: kept.join(', '), dropped, est, limit, trimmed: true }
}
