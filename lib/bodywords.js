// 提示词里的身体词 → 自动挑滑块 LoRA。
//
// 原则：
// 1. 一个维度只出一条，不累加（「巨乳+大胸」不该给 1.6，那是往模型脸上糊）
// 2. 手动指定（#lora / 组合）优先，同维已有时自动让路
// 3. 认不出来就什么都不做——宁可不动，不要瞎调

/** 每个维度：一条滑块 LoRA + 一正一反两组词 + 两个强度 */
export const BODY_RULES = [
  {
    dim: '胸',
    name: 'BreastSlider-KREA2-v2.safetensors',
    up: 0.8,
    down: -0.6,
    big: /(巨乳|爆乳|大胸|丰胸|胸部丰满|乳量|大欧派|huge breasts|big breasts|large breasts|big boobs|busty)/i,
    small: /(平胸|贫乳|小胸|飞机场|微乳|flat chest|small breasts|petite chest)/i,
  },
  {
    dim: '臀',
    name: 'ass_v2_krea2_loraholic.safetensors',
    up: 0.7,
    down: -0.5,
    big: /(翘臀|蜜桃臀|大屁股|丰臀|臀部丰满|厚臀|big ass|thick ass|round ass|bubble butt|wide hips)/i,
    small: /(扁平臀|扁臀|臀部扁平|小屁股|flat ass|small butt)/i,
  },
  {
    dim: '体型',
    name: 'bodyFIT_Krea2_FINAL_LoRA.safetensors',
    up: 0.6,
    down: -0.45,
    big: /(健身|肌肉|马甲线|腹肌|紧致|结实|athletic|muscular|toned|fit body|abs)/i,
    small: /(瘦|苗条|纤细|纤瘦|骨感|slim|skinny|slender|thin body|lean)/i,
  },
  {
    dim: '湿度',
    name: 'wetness_krea2_loraholic.safetensors',
    up: 0.6,
    down: -0.3,
    big: /(湿身|水湿|湿透|出汗|汗湿|淋湿|wet skin|sweaty|drenched|soaking wet)/i,
    small: /(干爽|干燥的皮肤|dry skin)/i,
  },
]

/** 从提示词里解析出该加的滑块 LoRA。skip = 已有/手动指定的文件名（带不带扩展名都行） */
export function parseBodyWords(text = '', { skip = [], rules = BODY_RULES, minLen = 0 } = {}) {
  const s = String(text ?? '')
  if (!s.trim()) return { loras: [], matched: [] }
  const taken = new Set(
    (Array.isArray(skip) ? skip : [])
      .filter(Boolean)
      .map((n) => String(n).replace(/^.*[\\/]/, '').replace(/\.safetensors$/i, '').toLowerCase()),
  )
  const loras = []
  const matched = []
  for (const r of rules) {
    const base = r.name.replace(/\.safetensors$/i, '').toLowerCase()
    if (taken.has(base)) continue // 手动/组合已经给这个维度设过了，让路
    const hitBig = r.big.test(s)
    const hitSmall = !hitBig && r.small.test(s)
    if (!hitBig && !hitSmall) continue
    const strength = hitBig ? r.up : r.down
    if (!Number.isFinite(strength) || strength === 0) continue
    loras.push({ name: r.name, strength, auto: true })
    matched.push({ dim: r.dim, word: hitBig ? 'big' : 'small', strength })
    taken.add(base)
  }
  return { loras, matched }
}

/** 给人看的一句话：「按提示词补了 胸 +0.8」 */
export function describeAutoBody(matched = []) {
  if (!Array.isArray(matched) || !matched.length) return ''
  return matched.map((m) => m.dim + ' ' + (m.strength > 0 ? '+' : '') + m.strength).join('、')
}
