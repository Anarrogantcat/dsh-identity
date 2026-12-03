/**
 * 提示词预算：按架构估 token，超了就裁，并**说清丢了什么**。
 *
 * 为什么需要：SD1.5 的 CLIP 只有 77 token，超了 ComfyUI 不报错、直接把后半截丢掉。
 * 提示词写得很详细的时候，用户以为生效了，其实一半没进模型。
 * Krea2 / Z-Image 用的是 qwen 系文本编码器，能吃的长得多，只留一个宽容的天花板防离谱。
 *
 * 1.9.361 修：以前只认英文逗号，整段中文提示词会被当成「一段」，
 * 超预算就整段丢——等于一个字都没进模型。现在中英文标点都算分隔，
 * 单段塞不下就保留能塞下的前半截，绝不整段丢。
 */

/** 各架构的 token 预算：sd15 留 2 个余量给起始/结束符 */
// krea2/zimage 用 qwen 系文本编码器，能吃很长；以前给 800 会真的裁掉用户的话（1.9.405 放宽）
export const PROMPT_LIMITS = { sd15: 75, zimage: 2000, krea2: 3000 }

/** 分隔符：中英文逗号、顿号、分号、句号、换行、竖线 */
const SEP = /[,，、;；。\n|]+/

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

/** 按 token 预算截出字符串前缀（逐字累加，够用就行；宁可少一个字也别超） */
function sliceByTokens(s, budget) {
  let acc = 0
  let out = ''
  for (const ch of String(s ?? '')) {
    const t = estimateTokens(ch)
    if (acc + t > budget) break
    out += ch
    acc += t
  }
  return out
}

/**
 * 裁到预算内。
 * 返回 { text, dropped, est, limit, trimmed }：
 *   dropped 是被裁掉的片段（原样），调用方该把它告诉用户，别静默吞掉。
 */
export function trimPrompt(text, arch = 'sd15') {
  const limit = PROMPT_LIMITS[arch] ?? PROMPT_LIMITS.sd15
  const raw = String(text ?? '').trim()
  const segs = raw.split(SEP).map((s) => s.trim()).filter(Boolean)
  const est = estimateTokens(segs.join(', '))
  if (est <= limit) return { text: segs.join(', '), dropped: [], est, limit, trimmed: false, emptied: false }

  const kept = []
  const dropped = []
  let acc = 0
  for (const s of segs) {
    const t = estimateTokens(s) + 1 // +1 算分隔符
    if (acc + t <= limit) {
      kept.push(s)
      acc += t
      continue
    }
    // 这一段整个塞不下：先试能塞下的前半截，剩下的才丢
    const room = limit - acc - 1
    if (room >= 8) {
      const head = sliceByTokens(s, room)
      if (head) {
        kept.push(head)
        acc += estimateTokens(head) + 1
        dropped.push('…' + s.slice(head.length))
        continue
      }
    }
    dropped.push(s)
  }

  // 兜底：绝不让整条提示词变空（整段太长时会走到这里）
  const emptied = kept.length === 0
  if (emptied) {
    const head = sliceByTokens(raw, Math.max(20, Math.floor(limit * 0.8)))
    if (head) kept.push(head)
  }
  return { text: kept.join(', '), dropped, est, limit, trimmed: true, emptied }
}
