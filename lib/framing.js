/**
 * 按提示词自动选画布：构图决定像素怎么分。
 *
 * 道理：同一张 2048 长边，人物占画面一半时脸只有 400 像素，特写时脸有 900 像素。
 * 所以「半身/特写」这类构图给竖图（像素全给人物），「壁纸/风景」给 16:9 横图。
 *
 * 长边按原生上限（2048）给，要不要再拉到 2560 由调用方决定。
 */

const RULES = [
  // 横屏壁纸 / 场景 / 风景 → 16:9
  { re: /(壁纸|桌面|wallpaper|横屏|横版|16:9|landscape|scenery|风景|山景|山脉|海景|城市)/i, ratio: [16, 9], why: '横屏壁纸', longEdge: 2560 },
  // 双人 / 群像 → 16:9 偏宽，塞得下
  { re: /(双人|两人|多人|群像|合照|two (women|girls|people)|group shot)/i, ratio: [4, 3], why: '多人' },
  // 特写 / 大头 → 9:16 竖，像素全给脸
  { re: /(特写|大头|面部|脸部特写|close[- ]?up|headshot|face shot)/i, ratio: [3, 4], why: '特写' },
  // 半身 / 人像 / 上身 → 9:16 竖
  { re: /(半身|人像|上半身|胸像|portrait|half[- ]?body|bust shot)/i, ratio: [3, 4], why: '半身/人像' },
  // 全身 / 立绘 → 9:16 竖（更高一点，够站）
  { re: /(全身|立绘|站姿|full[- ]?body|full length|standing)/i, ratio: [9, 16], why: '全身/立绘' },
]

/** 从提示词判断构图 → { width, height, why, kind } */
export function pickCanvas(userText, { longEdge = 2048 } = {}) {
  const s = String(userText ?? '')
  const L0 = Math.max(512, Math.min(2560, Number(longEdge) || 2048))
  for (const r of RULES) {
    if (!r.re.test(s)) continue
    const [a, b] = r.ratio
    const L = Math.max(512, Math.min(2560, Number(r.longEdge) || L0))
    // 长边给到 L，短边按比例算，并夹到 64 的倍数（扩散模型喜欢 8/16 的倍数）
    const round = (n) => Math.max(256, Math.min(2560, Math.round(n / 32) * 32))
    const width = round(a >= b ? L : (L * a) / b)
    const height = round(b >= a ? L : (L * b) / a)
    return { width, height, why: r.why, kind: r.why, upscaleTo: 0 }
  }
  // 没提构图/画布：不猜，固定 2K 竖图（1536×2048）
  // 自动画布只在提示词里明确写了构图或画布时才生效
  return { width: 1536, height: 2048, why: '默认 2K', kind: '默认', upscaleTo: 0 }
}

function round64(n) {
  return Math.max(256, Math.min(2560, Math.round(n / 32) * 32))
}
