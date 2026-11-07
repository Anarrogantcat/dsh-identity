/**
 * 说话这件事只有一个入口：拿上下文（记忆/现场）、拼提示词、产出文本。
 * 主动开口和接话都走这里——它们本来就是一回事，只是触发时机不同。
 */
import { memoryCard, recallNatural, takePendingRecall } from './memory.js'

/** 记忆注入：主回复和主动开口共用。返回卡片（给人看的块）与提示词用的短提示 */
export function memoryBrief(key, cfg, query = '') {
  if (!key) return { card: '', hint: '' }
  let card = ''
  try { card = memoryCard(key, cfg, query) } catch { card = '' }
  try {
    const q = takePendingRecall(key)
    if (q) {
      const hits = recallNatural(key, q, cfg, cfg?.memory?.recallTop ?? 5)
      if (hits.length) card += '\n\n# 补充回忆（关键词：' + q + '）\n' + hits.map((h) => '- [' + String(h.at).slice(0, 10) + '] ' + h.text).join('\n')
    }
  } catch { /* 按需回忆失败不影响主注入 */ }
  const hint = card
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .slice(0, 4)
    .map((l) => l.replace(/^- (\[[^\]]*\])?\[?[^\]]*\]?\s*/, '').trim())
    .filter(Boolean)
    .join('；')
    .slice(0, 120)
  return { card, hint }
}

/** 开口的提示词：给情境，不给范文。说得出具体的事才说，说不出就 NO */
export function speakPrompt({ self = '', reason = '', topicHint = '', memoryHint = '', maxChars = 25 } = {}) {
  return [
    '你是群里的一个普通成员，正在看大家聊天。',
    '现在你要开口了。说的必须是一件具体的事：某个人的某句话、你在想的事、你记得的某件事。',
    '长度不超过 ' + maxChars + ' 字，口语，像随手打出来的一句。',
    '如果你此刻没有具体可说的，就只输出 NO。',
    '记忆里记不清的细节，用「记得好像是…」这种说法，别把不确定的说成确定的，更不要补细节。',
    '说自己的时候用「我」或「本鱼」，别用名字叫自己（不要写成「大肥鱼，你…」）；也别把别人的原话当成自己要说的话。',
    '说自己的时候用「我」或「本鱼」，不要用名字叫自己（别写成「大肥鱼，你…」）；也不要拿别人的原话当自己要说的话。',
    self,
    reason ? '你想开口的原因：' + reason : '',
    topicHint ? '刚才有人在聊：' + String(topicHint).slice(0, 60) : '',
    memoryHint ? '你记得的事（可顺口提一句，不必强行提）：' + memoryHint : '',
  ].filter(Boolean).join('\n')
}

/**
 * 兜底：主动开口生成出来的句子不能是在叫自己。
 * 出现「<自己的名字/别名>，你…」这种句式直接丢——那是复读了别人叫她的句子。
 */
export function isSelfAddress(text = '', aliases = []) {
  const t = String(text || '').trim()
  if (!t) return false
  const names = ['大肥鱼', '鲸鱼娘', ...aliases].map((a) => String(a || '').trim()).filter(Boolean)
  for (const n of names) {
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp('^' + esc + '\\s*[，,：:！!]').test(t)) return true
  }
  return false
}
