/**
 * 承诺（L2）：答应 → 待办 → 兑现/逾期 → 进接续包与反思。
 *
 * 规则：
 *   · 只从「她真的说出口的话」里抓（origin=bot 的 talk），不从群友的话里抓
 *   · 幂等：同一句话只记一条（ref=promise:<sha>）
 *   · 状态：open → done / dropped；逾期（默认 2 天）由反思统计，不自动删
 *   · 接续包必须带未完成承诺；模型不能自己把承诺标成 done（#兑现 由 Owner）
 */
import { join } from 'node:path'
import { readJson, writeJson, dirs, sha, audit } from './store.js'

const PATH = () => join(dirs.root, 'promises.json')
const DAY = 86400000
/**
 * 承诺句式：第一人称的未来动作，或者「明天 / 回头 / 待会」这类明确的时间承诺。
 * 以前只要含「记得」就记，结果「谁还记得刚才在聊什么词条」「第二杯记得别再往下挖」
 * 全被当成承诺挂着——承诺池脏了，反思里的「还答应着的事」就没法看。
 */
export const PROMISE_RE = /(答应|回头|明天|后天|等下|待会|稍后|一会儿|帮你|陪你|我(?:会|去|来|弄|查|看|写|试|记得|记住|保证))/
/** 反问、提醒别人、感叹，都不是她在答应什么 */
const NOT_PROMISE_RE = /[?？]|吗[。！？\s]*$|谁|记得别/

function load() {
  const j = readJson(PATH(), null)
  if (!j || typeof j !== 'object' || !Array.isArray(j.items)) return { version: 1, items: [] }
  return j
}
function save(db) { writeJson(PATH(), db) }

/** 从她的一句话里抽承诺（gating 在调用方：只对 origin=bot 用） */
export function notePromise(peerKey, text, { at, ref, global = false } = {}) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
  if (!s || !PROMISE_RE.test(s)) return { ok: false, skipped: true }
  if (NOT_PROMISE_RE.test(s)) return { ok: false, skipped: true }
  const db = load()
  const id = 'p_' + sha(String(peerKey) + '|' + s, 10)
  if (db.items.some((x) => x.id === id)) return { ok: true, dup: true, id }
  const rec = {
    id,
    peerKey: String(peerKey),
    text: s,
    at: at ? new Date(at).toISOString() : new Date().toISOString(),
    ref: ref ? String(ref).slice(0, 80) : '',
    status: 'open',
    global: !!global,
  }
  db.items.push(rec)
  if (db.items.length > 300) db.items = db.items.slice(-300)
  save(db)
  audit('promise.add', { id, peer: String(peerKey).slice(0, 16) })
  return { ok: true, id, rec }
}

/** 带时间词的才算「说定了」，模糊答应（我先看看）只算待办，不轻易判逾期 */
const TIMEY_RE = /(今天|明天|后天|今晚|晚上|等会|等下|马上|一会儿|这周|下周|周[一二三四五六日天]|\d+\s*(点|分钟|小时|天))/
/** 逾期判定：带时间词的 7 天没兑现算逾期；没时间词的放宽到 14 天 */
function isOverdue(x, now) {
  if (x.status !== 'open') return false
  const age = now - Date.parse(x.at ?? 0)
  return TIMEY_RE.test(String(x.text ?? '')) ? age > 7 * DAY : age > 14 * DAY
}

export function listPromises({ status = '', peerKey = '' } = {}) {
  const db = load()
  const now = Date.now()
  return db.items
    .filter((x) => (!status || x.status === status) && (!peerKey || x.peerKey === peerKey))
    .map((x) => ({ ...x, ageDays: Number(((now - Date.parse(x.at ?? 0)) / DAY).toFixed(1)), overdue: isOverdue(x, now) }))
    .sort((a, b) => (b.overdue ? 1 : 0) - (a.overdue ? 1 : 0) || Date.parse(b.at ?? 0) - Date.parse(a.at ?? 0))
}

/** Owner 兑现/放弃；只影响状态，不改原文 */
export function closePromise(id, how = 'done') {
  const db = load()
  const it = db.items.find((x) => x.id === String(id))
  if (!it) return { ok: false, error: '没有这条承诺' }
  it.status = how === 'dropped' ? 'dropped' : 'done'
  it.closedAt = new Date().toISOString()
  save(db)
  audit('promise.close', { id: it.id, how: it.status })
  try { moodEvent(it.status === 'done' ? 'promise_kept' : 'promise_broken') } catch { /* ignore */ }
  return { ok: true, item: it }
}

/** 接续包用：未完成承诺（最多 3 条短句） */
export function openPromiseLines(peerKey, limit = 3) {
  const local = listPromises({ status: 'open', peerKey })
  const all = listPromises({ status: 'open' }).filter((x) => x.global && x.peerKey !== peerKey)
  return [...local, ...all]
    .sort((a, b) => (b.overdue ? 1 : 0) - (a.overdue ? 1 : 0) || Date.parse(b.at) - Date.parse(a.at))
    .slice(0, Math.max(1, limit))
    .map((x) => (x.overdue ? '· [逾期] ' : '· ') + x.text)
}

/** 反思用：逾期条目 */
export function overduePromises(peerKey = '') {
  return listPromises({ status: 'open', peerKey }).filter((x) => x.overdue)
}
