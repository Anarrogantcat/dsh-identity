/**
 * 半衰期记忆（算法思路借鉴 Yuuyuko-uu/dsh-fish-memory 的「鲜活度 + 强化」设计，实现为本插件自写）
 *   H = base × (1 + 2I)         半衰期随重要性延长（30 → 90 天）
 *   A = A0 × 2^(−Δ/H)           鲜活度，Δ 从「最后一次被提起」算
 *   E = emotion × 2^(−Δ/7)      情绪衰减更快
 *   C = s/(s+K)                 相关度（稀有词加权命中）
 *   P = C × (w0 + w1·A + w2·I + w3·E)
 * 只淡忘不删除；stable_profile 不衰减。
 *
 * 出处（后补）：每条记忆带 origin（谁说的）+ quote（原话）+ by（谁）+ status。
 *   origin = user（群友亲口说的）/ agent（本鱼自己概括的）/ web（网上看的）/ system
 *   注入只取 active；agent 的带 [自记] 标出来；群友亲口复述会把推断升级成事实。
 * 改口：correctMemory 不覆盖原条，旧的标 superseded 并指向新条，旧的不再注入。
 */
import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { readJson, writeJson, dirs, sha, appendJsonl, audit, updateJsonSync } from './store.js'
import { valence as moodValence } from './moodv2.js'

const DAY = 86400000
export const CATEGORIES = ['event', 'preference', 'promise', 'fact', 'mood', 'relation', 'feedback', 'stable_profile']
/** 记忆出处：群友亲口 / 本鱼自己概括 / 网上资料 / 系统内部 */
export const ORIGINS = ['user', 'agent', 'web', 'system']
const ORIGIN_OF_SOURCE = {
  group: 'user', c2c: 'user', auto: 'user', manual: 'user', member: 'user', web: 'user',
  marker: 'agent', diary: 'agent', compact: 'agent', reflection: 'agent', self: 'agent',
  system: 'system',
}
/** 老数据没有 origin 字段：按 source 推回去，未知的当「群友说的」（保守，宁可多信人） */
export function normalizeOrigin(origin, source) {
  const o = String(origin || '')
  if (ORIGINS.includes(o)) return o
  return ORIGIN_OF_SOURCE[String(source || '')] || 'user'
}
const originOfItem = (i) => normalizeOrigin(i?.origin, i?.source)

// 置信度：群友亲口说的 > 系统 > 本鱼自己推的 > 网上抄的。
// 老条目没这个字段，按出处给默认值，不回头改历史数据。
const CONFIDENCE_BY_ORIGIN = { user: 0.9, agent: 0.45, web: 0.4, system: 0.8 }
export function confidenceOf(item) {
  const c = Number(item?.confidence)
  if (Number.isFinite(c)) return Math.min(1, Math.max(0, c))
  return CONFIDENCE_BY_ORIGIN[originOfItem(item)] ?? 0.5
}
/** 还活着的条目：改口（superseded）/ 压成摘要（consolidated）/ 被推翻（overturned）都不再注入 */
const isLive = (i) => {
  const s = i?.status ?? 'active'
  return s !== 'superseded' && s !== 'consolidated' && s !== 'overturned'
}
const isDead = (i) => !isLive(i)
export const isLiveMemory = isLive
export const DEAD_STATUSES = Object.freeze(['superseded', 'consolidated', 'overturned'])

/** 「关于这个人」的类别：注入时人优先，不能被「最近发生的事」挤掉 */
export const PERSON_KINDS = new Set(['preference', 'fact', 'stable_profile', 'relation', 'promise', 'feedback'])
// 保底只覆盖「这个人是谁」；教训（feedback）有自己的规矩（只强插 24 小时内的），别拿老账凑数
const PERSON_SEED = new Set(['preference', 'fact', 'stable_profile', 'relation', 'promise'])

/** 全量卡（只存档、永不注入）：<memory>/<peerKey>.full.jsonl */
const fullPathOf = (peerKey) => join(dirs.memory, `${peerKey}.full.jsonl`)
/** 水位只提醒一次：level:peerKey:day */
const levelWarned = new Set()

function pathOf(peerKey) {
  return join(dirs.memory, `${peerKey}.json`)
}

function load(peerKey) {
  const db = readJson(pathOf(peerKey), null)
  if (db && Array.isArray(db.items)) return db
  return { items: [], df: {}, n: 0 }
}

function save(peerKey, db) {
  try { writeJson(pathOf(peerKey), db) } catch { /* ignore */ }
}

// ── 分词：CJK 二元组 + ASCII 词（够用且不需要词典）──
export function tokenize(text) {
  const out = new Set()
  const s = String(text ?? '').toLowerCase()
  for (const m of s.matchAll(/[a-z0-9_]{2,}/g)) out.add(m[0])
  const cjk = s.replace(/[^\u4e00-\u9fa5]+/g, ' ')
  for (const chunk of cjk.split(' ')) {
    if (!chunk) continue
    if (chunk.length === 1) out.add(chunk)
    for (let i = 0; i < chunk.length - 1; i++) out.add(chunk.slice(i, i + 2))
  }
  return [...out]
}

const clamp01 = (n) => Math.min(1, Math.max(0, Number(n) || 0))

export function addMemory(peerKey, { text, category = 'event', importance = 0.5, emotion = 0, valence = 0, at = null, source = '', msgId = '', origin = '', by = '', about = '', quote = '', supersedes = '' }, cfg) {
  const clean = String(text ?? '').trim()
  if (clean.length < 2) return null
  const db = load(peerKey)
  const id = sha(`${peerKey}:${clean}`, 16)
  const o = normalizeOrigin(origin, source)
  const exist = db.items.find((i) => i.id === id)
  if (exist) {
    // 重复提及 = 强化
    exist.hits = (exist.hits ?? 1) + 1
    exist.activation0 = clamp01((exist.activation0 ?? 1) + (cfg?.memory?.reinforce ?? 0.2) * (1 - (exist.activation0 ?? 1)))
    exist.activationAnchor = new Date().toISOString()
    // 又被提起一次 → 置信度也往上涨一点（越说越信）
    exist.confidence = clamp01(confidenceOf(exist) + (1 - confidenceOf(exist)) * 0.05)
    // 本鱼推断过的，群友亲口说了同样的话 → 升级成事实
    if (originOfItem(exist) === 'agent' && o === 'user') {
      exist.origin = 'user'
      exist.confirmedAt = new Date().toISOString()
      // 亲口确认过的推断，置信度抬到「基本可信」
      exist.confidence = Math.max(confidenceOf(exist), 0.9)
      if (by) exist.by = String(by).slice(0, 32)
      if (quote) exist.quote = String(quote).slice(0, 160)
    }
    save(peerKey, db)
    return exist
  }
  const item = {
    id,
    text: clean.slice(0, 600),
    category: CATEGORIES.includes(category) ? category : 'event',
    importance: clamp01(importance),
    emotion: clamp01(emotion),
    valence: Math.max(-1, Math.min(1, Number(valence) || 0)),
    at: at ?? new Date().toISOString(),
    createdAt: new Date().toISOString(),
    activation0: 1,
    activationAnchor: new Date().toISOString(),
    hits: 1,
    source,
    msgId,
    origin: o,
    confidence: CONFIDENCE_BY_ORIGIN[o] ?? 0.5,
    by: String(by || '').slice(0, 32),
    about: String(about || '').slice(0, 32),
    quote: String(quote || '').slice(0, 160),
    status: 'active',
    supersedes: String(supersedes || ''),
    pinned: false,
  }
  db.items.push(item)
  // 双卡：全量卡只追加存档（永不注入、按天保留），衰减卡才进提示词
  try { appendJsonl(fullPathOf(peerKey), { ...item, kind: 'add', archivedAt: new Date().toISOString() }) } catch { /* 存档失败不挡记忆 */ }
  for (const w of tokenize(clean)) db.df[w] = (db.df[w] ?? 0) + 1
  db.n += 1
  // 容量：只算「还活着」的条目；改口作废的只留最近 N 条做审计，不占正式容量。
  // （以前 500 条上限里混着作废条目，活着的记忆会被挤掉。）
  const cap = Math.max(10, Number(cfg?.memory?.maxPerPeer ?? 1200))
  const deadCap = Math.max(0, Math.min(1000, Number(cfg?.memory?.supersededKeep ?? 200)))
  const live = db.items.filter(isLive)
  const dead = db.items.filter(isDead)
  let keptLive = live
  if (live.length > cap) {
    const keepFirst = live.filter((i) => i.pinned || i.category === 'stable_profile')
    const rest = live.filter((i) => !(i.pinned || i.category === 'stable_profile'))
      .map((i) => ({ i, p: scoreOf(i, '', cfg, Date.now()).P }))
      .sort((a, b) => b.p - a.p)
      .slice(0, Math.max(0, cap - keepFirst.length))
      .map((x) => x.i)
    keptLive = [...keepFirst, ...rest]
  }
  db.items = deadCap > 0 ? [...keptLive, ...dead.slice(-deadCap)] : keptLive
  save(peerKey, db)
  memoryWatermark(peerKey, keptLive.length, cap)
  return item
}

/** 水位：80/90/100%，每 peer 每档每天最多提醒一次（只审计，不删 durable） */
function memoryWatermark(peerKey, used, cap) {
  try {
    const ratio = cap > 0 ? used / cap : 0
    const level = ratio >= 1 ? 100 : ratio >= 0.9 ? 90 : ratio >= 0.8 ? 80 : 0
    if (!level) return
    const day = new Date().toISOString().slice(0, 10)
    const key = level + ':' + peerKey + ':' + day
    if (levelWarned.has(key)) return
    levelWarned.add(key)
    audit('memory.watermark', { peer: String(peerKey).slice(0, 16), level, used, cap })
  } catch { /* ignore */ }
}

/** 全量卡读取（面板/按需翻查用；绝不进提示词） */
export function fullCard(peerKey, limit = 200) {
  try {
    const p = fullPathOf(peerKey)
    if (!existsSync(p)) return []
    return readFileSync(p, 'utf8').split('\n').filter(Boolean).slice(-limit).map((l) => {
      try { return JSON.parse(l) } catch { return null }
    }).filter(Boolean)
  } catch { return [] }
}

function freshness(item, cfg, now) {
  if (item.category === 'stable_profile' || item.pinned) return 1
  // 置信度加权：拿不准的事淡得更快（半衰期打折），说得越真记得越久
  const conf = confidenceOf(item)
  const H = (cfg?.memory?.baseHalfLifeDays ?? 30) * (1 + 2 * clamp01(item.importance)) * (0.5 + 0.5 * conf)
  const anchor = Date.parse(item.activationAnchor ?? item.at ?? item.createdAt ?? '') || now
  const days = Math.max(0, (now - anchor) / DAY)
  const A0 = clamp01(item.activation0 ?? 1)
  return A0 * Math.pow(2, -days / H)
}

function relevance(item, query, db) {
  const q = tokenize(query)
  if (q.length === 0) return 0
  const mWords = new Set(tokenize(item.text))
  const n = db.n || 0
  const top = Math.log(n + 1) || 1
  let s = 0
  for (const w of q) {
    if (!mWords.has(w)) continue
    const df = db.df[w] ?? 1
    const rarity = Math.min(1, Math.max(0, Math.log((n + 1) / (df + 1)) / top))
    s += rarity + 0.15 // 保底分，避免全部为 0
  }
  return s / (s + 1)
}

export function scoreOf(item, query, cfg, now = Date.now()) {
  const w = cfg?.memory ?? {}
  const C = relevance(item, query, load('__none__'))
  const A = freshness(item, cfg, now)
  const I = clamp01(item.importance) * (0.6 + 0.4 * confidenceOf(item))
  const days = Math.max(0, (now - (Date.parse(item.at ?? item.createdAt ?? '') || now)) / DAY)
  const E = clamp01(item.emotion) * Math.pow(2, -days / (w.emotionHalfLifeDays ?? 7))
  const P = C * ((w.wBaseline ?? 0.05) + (w.wActivation ?? 0.45) * A + (w.wImportance ?? 0.35) * I + (w.wEmotion ?? 0.15) * E)
  return { C, A, E, I, P }
}

/** 打分：活着的条目 × 相关度/新鲜度/重要性/情绪 → {item, C, A, P} */
function scoreAll(db, query, cfg, now = Date.now()) {
  const w = cfg?.memory ?? {}
  const hasQuery = String(query ?? '').trim().length > 0
  const mv = moodValence()
  const alive = db.items.filter(isLive)
  return alive.map((i) => {
    const C = hasQuery ? relevance(i, query, db) : 1
    const A = freshness(i, cfg, now)
    const I = clamp01(i.importance) * (0.6 + 0.4 * confidenceOf(i))
    const days = Math.max(0, (now - (Date.parse(i.at ?? i.createdAt ?? '') || now)) / DAY)
    const E = clamp01(i.emotion) * Math.pow(2, -days / (w.emotionHalfLifeDays ?? 7))
    let P = C * ((w.wBaseline ?? 0.05) + (w.wActivation ?? 0.45) * A + (w.wImportance ?? 0.35) * I + (w.wEmotion ?? 0.15) * E)
    P *= 1 + 0.25 * (Number(i.valence || 0) * mv)
    return { item: i, C, A, P }
  })
}

/**
 * 注入挑选：固定阈值 vs 动态阈值。
 * 动态：先看最高分够不够格（floor），再看相邻名次有没有「断崖」（gapRatio），
 * 断崖之后那些都是陪跑，带进去只是稀释注意力。上限仍是 injectTop。
 */
export function pickInject(scored, cfg) {
  const w = cfg?.memory ?? {}
  const minC = w.recallMinC ?? 0.15
  const cap = Math.max(1, Math.min(10, Number(w.injectTop ?? 3) || 3))
  const ranked = (scored || []).filter((x) => x.C >= minC).sort((a, b) => b.P - a.P)
  if (!ranked.length) return { picked: [], why: 'no-candidate' }
  if (w.dynamicThreshold === false) return { picked: ranked.slice(0, cap), why: 'fixed' }
  const floor = Math.max(0, Math.min(1, Number(w.injectFloor ?? 0.2)))
  if (ranked[0].P < floor) return { picked: [], why: 'below-floor' }
  const ratio = Math.max(1.05, Number(w.injectGapRatio ?? 1.35))
  let cut = Math.min(cap, ranked.length)
  for (let i = 1; i < cut; i++) {
    const prev = ranked[i - 1].P
    const cur = ranked[i].P
    if (!(cur > 0) || prev / cur >= ratio) { cut = i; break }
  }
  return { picked: ranked.slice(0, Math.max(1, cut)), why: 'gap' }
}

/** 召回：按 C 过门槛，再按 P 排序；命中即强化 */
export function recall(peerKey, query, cfg, top = 5) {
  const db = load(peerKey)
  if (db.items.length === 0) return []
  const w = cfg?.memory ?? {}
  const minC = w.recallMinC ?? 0.15
  const picked = scoreAll(db, query, cfg).filter((x) => x.C >= minC).sort((a, b) => b.P - a.P).slice(0, top)
  for (const p of picked) {
    p.item.activation0 = clamp01((p.item.activation0 ?? 1) + (w.reinforce ?? 0.2) * (1 - (p.item.activation0 ?? 1)))
    p.item.activationAnchor = new Date().toISOString()
    p.item.confidence = clamp01(confidenceOf(p.item) + (1 - confidenceOf(p.item)) * 0.05)
    p.item.hits = (p.item.hits ?? 1) + 1
  }
  if (picked.length) save(peerKey, db)
  return picked.map((p) => ({ ...p.item, _C: p.C, _P: p.P }))
}

const fmtDate = (iso) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 记忆卡：注入系统提示（每条带时间；出处不是群友亲口说的会标出来） */
export function memoryCard(peerKey, cfg, query = '') {
  const db = load(peerKey)
  if (!db.items.length) return ''
  const w = cfg?.memory ?? {}
  const scored = scoreAll(db, query, cfg)
  const cand = scored.filter((x) => x.C >= (w.recallMinC ?? 0.15)).length
  const { picked, why } = pickInject(scored, cfg)
  // 刚被纠正过的，一定带上：教训不能被「断崖」砍掉。
  // 「被提醒过的事下次记得住」靠的是它真的进了上下文，而不是存在文件里。
  try {
    const now = Date.now()
    const recentFb = db.items
      .filter((i) => isLive(i) && i.category === 'feedback')
      .filter((i) => now - (Date.parse(i.at ?? i.createdAt ?? '') || 0) < 24 * 3600000)
      .sort((a, b) => (Date.parse(b.at ?? b.createdAt ?? '') || 0) - (Date.parse(a.at ?? a.createdAt ?? '') || 0))[0]
    if (recentFb && !picked.some((x) => x.item.id === recentFb.id)) {
      picked.unshift({ item: recentFb, C: 1, A: freshness(recentFb, cfg, now), P: 1 })
    }
  } catch { /* ignore */ }

  // 人优先：分数不够也先把「关于这个人」的补到 min(3, 池里有的)。
  // 老记忆的鲜活度 A 很低，会被 floor / 断崖砍掉——以前就是这样「记得一堆事，却说不出对方是谁」。
  try {
    const minC = w.recallMinC ?? 0.15
    const isPerson = (x) => PERSON_SEED.has(String(x?.item?.category ?? x?.category ?? ''))
    const pickedIds = new Set(picked.map((x) => x.item.id))
    const pool = scored
      .filter((x) => x.C >= minC && isPerson(x) && !pickedIds.has(x.item.id))
      .sort((a, b) => b.P - a.P)
    const want = Math.min(3, picked.filter(isPerson).length + pool.length)
    let have = picked.filter(isPerson).length
    for (const e of pool) {
      if (have >= want) break
      picked.push(e)
      pickedIds.add(e.item.id)
      have += 1
    }
  } catch { /* 保底失败不影响注入 */ }
  logCut(peerKey, why, picked.length, cand)
  if (!picked.length) return ''
  // 只强化真正进了提示词的那几条（以前是 top-n 全强化，被砍掉的也涨分）
  for (const p of picked) {
    p.item.activation0 = clamp01((p.item.activation0 ?? 1) + (w.reinforce ?? 0.2) * (1 - (p.item.activation0 ?? 1)))
    p.item.activationAnchor = new Date().toISOString()
    p.item.confidence = clamp01(confidenceOf(p.item) + (1 - confidenceOf(p.item)) * 0.05)
    p.item.hits = (p.item.hits ?? 1) + 1
  }
  save(peerKey, db)
  const items = picked.map((p) => ({ ...p.item, _C: p.C, _P: p.P }))
  const header = '# 长期记忆（本会话，按相关度挑选；日期为事情发生/记下的时间）'
  const room = Math.max(80, Number(cfg?.memory?.injectChars ?? 800) || 800) - header.length
  const personRoom = Math.max(60, Math.min(300, Math.floor(room * 0.45)))
  const lines = []
  let used = 0
  const push = (line) => {
    if (!line || used + line.length > room) return false
    lines.push(line)
    used += line.length + 1
    return true
  }
  const lineOf = (i) => `- ${originTag(i.origin)}[${fmtDate(i.at)}] ${i.text}`
  // 人记事分两种：关于「这个人」的（偏好/事实/关系/教训）和「最近发生了什么」。
  // 以前混成一条流水账，注入时原话把事实挤掉——记得一堆事，却说不出对方是谁。
  const person = items.filter((i) => PERSON_KINDS.has(String(i.category ?? '')))
  const events = items.filter((i) => !PERSON_KINDS.has(String(i.category ?? '')))
  if (person.length && events.length) {
    push('关于这个人：')
    let pu = 0
    for (const i of person) {
      const line = lineOf(i)
      if (pu + line.length > personRoom) break
      if (!push(line)) break
      pu += line.length + 1
    }
    if (push('最近发生的事：')) for (const i of events) if (!push(lineOf(i))) break
  } else {
    // 只有一类时不硬加小标题，保持原来的样子
    for (const i of items) if (!push(lineOf(i))) break
  }
  if (!lines.length) return ''
  return `${header}\n${lines.join('\n')}`
}

/** 注入决策留痕：每个 peer 每分钟最多一条，够回答"这次为什么只带 1 条" */
const lastCutLog = new Map()
function logCut(peerKey, why, took, cand) {
  try {
    const now = Date.now()
    const prev = lastCutLog.get(peerKey) ?? 0
    if (now - prev < 60000) return
    lastCutLog.set(peerKey, now)
    if (lastCutLog.size > 200) { const k = lastCutLog.keys().next().value; lastCutLog.delete(k) }
    audit('memory.inject', { peer: String(peerKey).slice(0, 12), why, took, cand })
  } catch { /* ignore */ }
}

/** 注入时的出处前缀：群友亲口说的不加，别的加一句，免得把推断当事实说 */
function originTag(origin) {
  const o = normalizeOrigin(origin, '')
  if (o === 'agent') return '[本鱼记的]'
  if (o === 'web') return '[网上]'
  if (o === 'system') return '[系统]'
  return ''
}

/** 按人取记忆：about/by 命中，或正文里出现 TA 的名字（防串人） */
export function recallAbout(peerKey, { who = '', nick = '' } = {}, limit = 5) {
  const w = String(who || '')
  const n = String(nick || '').trim()
  if (!w && !n) return []
  const db = load(peerKey)
  const hit = db.items.filter((i) => i && i.status === 'active' && !i.supersededBy && (
    (w && String(i.about || '') === w) || (n && String(i.text || '').includes(n))
  ))
  hit.sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0))
  return hit.slice(0, Math.max(1, limit))
}

/** 按时间窗口取：索引二（按时间），最近 N 天或指定区间 */
export function byTime(peerKey, { fromMs = 0, toMs = Date.now(), limit = 5 } = {}) {
  const db = load(peerKey)
  const at = (i) => Date.parse(i.at ?? i.createdAt ?? '') || 0
  return db.items
    .filter((i) => i && i.status !== 'dropped' && !i.supersededBy)
    .filter((i) => { const t = at(i); return t >= fromMs && t <= toMs })
    .sort((a, b) => at(b) - at(a))
    .slice(0, Math.max(1, limit))
}

/**
 * 把「前天」「三天前」「上周」「关于老王」这类说法翻成检索条件。
 * 人先于时间：说了「关于谁」就按人找，别把别人的事答出去。
 */
export function parseRecallQuery(q = '', now = Date.now()) {
  const s = String(q)
  const day = 86400000
  let fromMs = 0
  let toMs = now
  // 中文数字也要认：「三天前」「十天前」
  const CN = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
  const cnNum = (t) => {
    if (!t) return 0
    if (/^\d+$/.test(t)) return Number(t)
    if (t === '十') return 10
    const m2 = t.match(/^([一二两三四五六七八九])?(十)?([一二三四五六七八九])?$/)
    if (!m2) return 0
    const a = CN[m2[1]] || 0
    const b = CN[m2[3]] || 0
    if (m2[2]) return (a || 1) * 10 + b
    return a || b || 0
  }
  const rel = s.match(/(\d+|[一二两三四五六七八九十]+)\s*天前/)
  if (rel) { const n = cnNum(rel[1]) || 1; fromMs = now - (n + 1) * day; toMs = now - n * day + day }
  else if (/前天/.test(s)) { fromMs = now - 2 * day; toMs = now - day }
  else if (/昨天|昨晚/.test(s)) { fromMs = now - day; toMs = now }
  else if (/上周|上星期/.test(s)) { fromMs = now - 14 * day; toMs = now - 7 * day }
  else if (/今天|刚才|刚刚/.test(s)) { fromMs = now - day; toMs = now }
  const m = s.match(/关于\s*([^\s，,。?？!！]{1,12})/)
  const who = m ? m[1].replace(/(的)?(事|话|情况|近况)$/, '') : ''
  return { fromMs, toMs, who, hasTime: fromMs > 0 }
}

/** 自然召回：人 → 时间 → 关键词，逐级兜底；都不中就给空，不硬编 */
export function recallNatural(peerKey, q, cfg = {}, limit = 5) {
  const { fromMs, toMs, who, hasTime } = parseRecallQuery(q)
  let hits = []
  if (who) hits = recallAbout(peerKey, { who, nick: who }, limit)
  if (!hits.length && hasTime) hits = byTime(peerKey, { fromMs, toMs, limit })
  if (!hits.length) hits = recall(peerKey, q, cfg, limit)
  return hits
}

/**
 * 挑一件「可以顺口提」的旧事：至少隔一天、置信够高、最近没提过。
 * 主动提旧事是像人的关键动作——但提错人、提烂梗就变尬，所以门槛在这。
 */
function oldStoryDailyFile() { return join(dirs.root, 'memory-oldstory-daily.json') }
function oldStoryDayKey(peerKey, now) {
  const d = new Date(now)
  const day = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  return String(peerKey) + '|' + day
}
function oldStoryQuotaLeft(peerKey, now, dailyMax) {
  if (!(dailyMax > 0)) return true
  const file = oldStoryDailyFile()
  const db = readJson(file, {}) || {}
  return Number(db[oldStoryDayKey(peerKey, now)] || 0) < dailyMax
}
function oldStoryMark(peerKey, now) {
  const file = oldStoryDailyFile()
  try {
    updateJsonSync(file, {}, (db) => {
      const k = oldStoryDayKey(peerKey, now)
      db[k] = Number(db[k] || 0) + 1
      // 只留最近 3 天，别把计数器撑大
      const keys = Object.keys(db)
      if (keys.length > 60) for (const kk of keys.slice(0, keys.length - 60)) delete db[kk]
      return db
    })
  } catch { /* 计数失败就不拦 */ }
}

export function oldStory(peerKey, { now = Date.now(), minAgeDays = 1, minConf = 0.6, cooldownDays = 3, dailyMax = 1, limit = 8 } = {}) {
  if (!oldStoryQuotaLeft(peerKey, now, dailyMax)) return null
  const db = load(peerKey)
  const day = 86400000
  const at = (i) => Date.parse(i.at ?? i.createdAt ?? '') || 0
  const cand = db.items
    .filter((i) => i && i.status === 'active' && !i.supersededBy && !i.pinned)
    .filter((i) => (now - at(i)) >= minAgeDays * day)
    .filter((i) => Number(confidenceOf(i).toFixed(2)) >= minConf)
    .filter((i) => !i.recalledAt || (now - (Date.parse(i.recalledAt) || 0)) >= cooldownDays * day)
    .sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0))
    .slice(0, Math.max(1, limit))
  const pick = cand[0]
  if (!pick) return null
  pick.recalledAt = new Date(now).toISOString()
  pick.recallCount = (pick.recallCount ?? 0) + 1
  save(peerKey, db)
  oldStoryMark(peerKey, now)
  return pick
}

export function listMemory(peerKey) {
  return load(peerKey).items.map((i) => ({
    id: i.id, text: i.text, category: i.category, at: i.at,
    importance: i.importance, emotion: i.emotion, hits: i.hits,
    pinned: !!i.pinned,
    origin: originOfItem(i),
    confidence: Number(confidenceOf(i).toFixed(2)),
    source: String(i.source ?? ''),
    by: i.by ?? '',
    quote: i.quote ?? '',
    status: i.status ?? 'active',
    supersedes: i.supersedes ?? '',
    supersededBy: i.supersededBy ?? '',
    correctedAt: i.correctedAt ?? '',
    overturnedAt: i.overturnedAt ?? '',
    overturnReason: i.overturnReason ?? '',
    overturnedBy: i.overturnedBy ?? '',
    P: Number(scoreOf(i, '', {}, Date.now()).P.toFixed(3)),
    A: Number(freshness(i, {}, Date.now()).toFixed(3)),
  }))
}

/**
 * 唯一定位一条活着的记忆。
 * 借 companion 的 old_text 规矩：命中多条就拒绝，别拿第一条凑合——
 * 拿错一条的代价是把别人的事实改没了。
 */
function pickUnique(db, { id = '', keyword = '' } = {}) {
  const key = String(id || '').trim()
  if (key) {
    const hit = db.items.find((i) => i.id === key)
    return hit ? { target: hit } : { error: '没找到这条记忆' }
  }
  const kw = String(keyword || '').trim()
  if (!kw) return { error: '没给 id 也没给关键词' }
  const hits = db.items.filter((i) => isLive(i) && String(i.text).includes(kw))
  if (!hits.length) return { error: '没找到要改的那条' }
  if (hits.length > 1) {
    return {
      error: '匹配到多条，给一段更具体的原文',
      matches: hits.slice(0, 5).map((i) => ({ id: i.id, text: String(i.text).slice(0, 40) })),
    }
  }
  return { target: hits[0] }
}

/**
 * 改口：把记错的那条作废（不删，标 superseded 并指向新条），新条记成群友说的。
 * 注入口径只认 active，所以旧的不会和新的一起冒出来。
 * 找不到、或关键词命中多条就返回 ok:false，不硬写。
 */
export function correctMemory(peerKey, { id = '', keyword = '', text = '', by = '', quote = '', cfg = {} } = {}) {
  const clean = String(text ?? '').trim().slice(0, 600)
  if (clean.length < 2) return { ok: false, reason: '没有新的说法' }
  const db = load(peerKey)
  const picked = pickUnique(db, { id, keyword })
  if (!picked.target) return { ok: false, reason: picked.error, matches: picked.matches }
  const target = picked.target
  // 先作废旧条再写新条：容量是按「活着的」算的，旧条还挂着 active 时写新条，
  // 会多占一个名额把别的活记忆挤掉。
  target.status = 'superseded'
  target.correctedAt = new Date().toISOString()
  save(peerKey, db)
  const added = addMemory(peerKey, {
    text: clean,
    category: target.category || 'fact',
    importance: Math.max(clamp01(target.importance), 0.7),
    origin: 'user',
    by,
    quote: quote || clean,
    supersedes: target.id,
  }, cfg)
  if (!added) return { ok: false, reason: '新说法没存进去' }
  const db2 = load(peerKey)
  const old = db2.items.find((i) => i.id === target.id)
  if (old) old.supersededBy = added.id
  const fresh = db2.items.find((i) => i.id === added.id)
  if (fresh) {
    fresh.status = 'active'
    fresh.supersedes = target.id
  }
  save(peerKey, db2)
  try { audit('memory.correct', { peer: String(peerKey).slice(0, 16), oldId: target.id, newId: added.id }) } catch { /* ignore */ }
  return { ok: true, oldId: target.id, newId: added.id }
}

/**
 * 推翻：这条被证明是错的。
 *
 * 跟「改口」不是一回事：改口是「有了新的说法替换它」（superseded，指向新条），
 * 推翻是「这件事本来就不是这样」（overturned，没有替代品）。
 * 两种都不再注入，但面板/统计要能分清——不然「被证伪」会被当成「被更新」。
 * 不删：错也要留痕，之后复盘能看到自己哪次推错了。
 */
export function overturnMemory(peerKey, { id = '', keyword = '', reason = '', by = '' } = {}) {
  const db = load(peerKey)
  const picked = pickUnique(db, { id, keyword })
  if (!picked.target) return { ok: false, reason: picked.error, matches: picked.matches }
  const target = picked.target
  if (target.status === 'overturned') return { ok: true, id: target.id, already: true }
  target.status = 'overturned'
  target.overturnedAt = new Date().toISOString()
  target.overturnReason = String(reason || '').slice(0, 80)
  if (by) target.overturnedBy = String(by).slice(0, 32)
  save(peerKey, db)
  try { audit('memory.overturn', { peer: String(peerKey).slice(0, 16), id: target.id, reason: target.overturnReason }) } catch { /* ignore */ }
  return { ok: true, id: target.id, text: String(target.text).slice(0, 60) }
}

export function forgetMemory(peerKey, { id, keyword }) {
  const db = load(peerKey)
  const before = db.items.length
  if (id) db.items = db.items.filter((i) => i.id !== id)
  else if (keyword) db.items = db.items.filter((i) => !i.text.includes(keyword))
  save(peerKey, db)
  return before - db.items.length
}

export function pinMemory(peerKey, id, pinned = true) {
  const db = load(peerKey)
  const it = db.items.find((i) => i.id === id || i.text.includes(id))
  if (it) { it.pinned = pinned; save(peerKey, db) }
  return !!it
}

/** 记忆体检（面板用）：各状态多少条、高置信多少条 —— 让「已推翻 / 已压成摘要」看得见 */
export function memoryStats(peerKey) {
  const db = load(peerKey)
  const by = { active: 0, superseded: 0, consolidated: 0, overturned: 0 }
  let high = 0
  for (const i of db.items) {
    const s = String(i?.status ?? 'active')
    by[s] = (by[s] ?? 0) + 1
    if (confidenceOf(i) >= 0.85 && s === 'active') high += 1
  }
  return {
    total: db.items.length,
    active: by.active,
    superseded: by.superseded,
    consolidated: by.consolidated,
    overturned: by.overturned,
    highConfidence: high,
  }
}

/** TTL 清理：太老且一直没被想起来的条目清掉（默认 180 天，0=不清理） */
export function prunePeer(peerKey, ttlDays = 180) {
  if (!ttlDays || ttlDays <= 0) return 0
  const db = load(peerKey)
  const now = Date.now()
  const before = db.items.length
  db.items = db.items.filter((i) => {
    if (i.pinned || i.category === 'stable_profile') return true
    const t = Date.parse(i.at ?? i.createdAt ?? '') || now
    const ageDays = (now - t) / DAY
    if (ageDays < ttlDays) return true
    return (i.activation0 ?? 1) > 0.2 && (i.hits ?? 1) > 2
  })
  if (db.items.length !== before) save(peerKey, db)
  return before - db.items.length
}

/** 词频前 N（巩固摘要用；不引词典，二元组够粗但够用） */
function topWords(texts, n = 6) {
  const freq = new Map()
  for (const t of texts) {
    for (const w of tokenize(t)) {
      if (w.length < 2 || /^\d+$/.test(w)) continue
      freq.set(w, (freq.get(w) ?? 0) + 1)
    }
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([w]) => w)
}

/**
 * 巩固：7 天以上的「最近发生的事」压成一条摘要，原话不删（全量卡 .full.jsonl 早就存着）。
 *
 * 只压 event：偏好/事实/关系/承诺/教训是「这个人是谁」，压不得——人不能被摘要吞掉。
 * 压完原条 status = consolidated：不再注入、不占注入名额，文件里还在，翻全量卡能查到。
 */
export function consolidatePeer(peerKey, { cfg = {}, now = Date.now(), olderThanDays = null, minCount = null } = {}) {
  const days = Math.max(1, Number(olderThanDays ?? cfg?.memory?.consolidateDays ?? 7))
  const minN = Math.max(2, Number(minCount ?? cfg?.memory?.consolidateMin ?? 5))
  const db = load(peerKey)
  if (!db.items.length) return { ok: true, retired: 0, digestId: '' }
  const cutoff = now - days * DAY
  const old = db.items.filter((i) =>
    isLive(i) &&
    String(i.category) === 'event' &&
    !i.pinned &&
    String(i.source ?? '') !== 'consolidate' &&
    (Date.parse(i.at ?? i.createdAt ?? '') || now) < cutoff)
  if (old.length < minN) return { ok: true, retired: 0, digestId: '', reason: 'too-few', candidates: old.length }

  const times = old.map((i) => Date.parse(i.at ?? i.createdAt ?? '') || 0).sort((a, b) => a - b)
  const from = fmtDate(new Date(times[0]).toISOString())
  const to = fmtDate(new Date(times[times.length - 1]).toISOString())
  const words = topWords(old.map((i) => String(i.text ?? '')), 6)
  const text = `之前那段时间（${from} 到 ${to}）聊到的事，压成一条：${words.join('、') || '一些零碎话题'}（${old.length} 条旧事）`
  const digest = addMemory(peerKey, { text, category: 'event', importance: 0.3, origin: 'agent', source: 'consolidate' }, cfg)
  if (!digest) return { ok: false, retired: 0, digestId: '', reason: 'digest-failed' }
  // 退休旧条走 updateJsonSync：同一个槽里重读再写，
  // 不再靠「addMemory 之后记得手动 load 一遍」这种补丁（companion 的 enqueue 思路）。
  let retired = 0
  updateJsonSync(pathOf(peerKey), { items: [], df: {}, n: 0 }, (db2) => {
    for (const i of db2.items) {
      if (String(i.category) !== 'event' || String(i.status ?? 'active') !== 'active' || i.pinned) continue
      if ((Date.parse(i.at ?? i.createdAt ?? '') || now) >= cutoff) continue
      i.status = 'consolidated'
      i.consolidatedInto = digest.id
      i.consolidatedAt = new Date(now).toISOString()
      retired += 1
    }
    return db2
  })
  audit('memory.consolidate', { peer: String(peerKey).slice(0, 16), retired, digest: text.slice(0, 40) })
  return { ok: true, retired, digestId: digest.id, text }
}

/** 召回悬挂：模型输出 [[recall: 词]] → 下一轮把结果补进系统提示 */
const pendingRecall = new Map()
export function queueRecall(peerKey, query) {
  pendingRecall.set(peerKey, String(query ?? '').trim().slice(0, 40))
}
export function takePendingRecall(peerKey) {
  const q = pendingRecall.get(peerKey)
  if (q === undefined) return null
  pendingRecall.delete(peerKey)
  return q
}
