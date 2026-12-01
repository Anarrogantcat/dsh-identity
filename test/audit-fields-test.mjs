/**
 * 审计字段测试：事件名不许被业务数据盖掉；turn/end 失败必须留下 onebot.turnError。
 *
 * 回归的坑：store.audit 以前是 `{ at, kind, ...data }`，data 里带 kind 就把事件名覆盖了。
 * 结果 `audit('onebot.turnError', { kind: 'ACCOUNT_QUOTA' })` 在 audit.jsonl 里变成
 * `{"kind":"ACCOUNT_QUOTA",...}`——55 条 turnError 全隐身，验收时只能看到「神秘 ACCOUNT_QUOTA」。
 */
process.env.DSH_HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-dev-audit-fields'
import { rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
const HOME = process.env.DSH_HOME
try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }
mkdirSync(HOME + '/profiles/desktop', { recursive: true })
const base = new URL('../', import.meta.url).href
const { ensureDirs, dirs, audit } = await import(base + 'lib/store.js')
const { join } = await import('node:path')
ensureDirs()

const ok = []
const A = (n, c, e) => ok.push([n, !!c, e])
const AUDIT = join(dirs.logs, 'audit.jsonl')
const lines = () => {
  try { return readFileSync(AUDIT, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] }
}
const last = () => lines()[lines().length - 1]

// ── 1. store.audit 保留字段 ──
audit('plain.event', { peer: '83014893', ok: true })
A('普通事件名不被改', last().kind === 'plain.event', last())
A('业务字段原样保留', last().peer === '83014893' && last().ok === true, last())

audit('onebot.turnError', { kind: 'ACCOUNT_QUOTA', msg: 'Insufficient Balance' })
A('data.kind 不再覆盖事件名', last().kind === 'onebot.turnError', last())
A('撞名的子类型挪到 sub', last().sub === 'ACCOUNT_QUOTA', last())
A('没有多出 ACCOUNT_QUOTA 事件', !lines().some((x) => x.kind === 'ACCOUNT_QUOTA'), lines().map((x) => x.kind))

audit('evt.withAt', { at: '1999-01-01T00:00:00.000Z', n: 1 })
A('data.at 不覆盖时间戳', String(last().at).slice(0, 4) === new Date().getFullYear().toString(), last())
A('data 里其它字段还在', last().n === 1, last())

// ── 2. turn/end 失败 → onebot.turnError（真通道、真事件） ──
writeFileSync(HOME + '/profiles/desktop/cordis.patch.yml', "- id: im-qqbot\n  config:\n    appId: '1905982004'\n    appSecret: dummy\n", 'utf8')
const CH = await import(base + 'lib/onebot-channel.js')
const { loadConfig, saveConfig, clone, DEFAULTS } = await import(base + 'lib/config.js')
const cfg = clone(DEFAULTS)
cfg.transport.mode = 'onebot'
saveConfig(cfg)

const ctx = {
  get: (n) => (n === 'sessions' ? { flush: async () => {} } : null),
  on: () => () => {},
}
const ch = new CH.OneBotChannel({
  ctx,
  gate: { onInbound: async () => false, onOutbound: async (b, m, a) => ({ args: a }) },
  client: { call: async () => ({}) },
  logger: { info() {}, warn() {}, debug() {} },
})
const chat = { key: 'group:830148935', scope: 'group', peer: '830148935', sid: 'ba13ab40-0000-0000-0000-000000000000', target: { scope: 'group', targetId: '830148935' }, agent: { session: {} } }
ch.chats.set(chat.key, chat)
ch.bySession.set(chat.sid, chat)

const before = lines().length
ch.onSessionEvent(
  { header: { id: chat.sid } },
  { type: 'turn/end', data: { turn: 403, reason: { kind: 'error', error: { message: 'Insufficient Balance (request_id: x)', code: 'ACCOUNT_QUOTA', status: 402 } } } },
)
const rec = lines().slice(before).find((x) => x.kind === 'onebot.turnError')
A('turn/end 失败落 onebot.turnError', !!rec, lines().slice(before))
A('带上 code / status', rec && rec.code === 'ACCOUNT_QUOTA' && rec.status === 402, rec)
A('带上 peer / sid / turn', rec && rec.peer === '830148935' && rec.sid === 'ba13ab40' && rec.turn === 403, rec)
A('失败不再伪装成 ACCOUNT_QUOTA 事件', !lines().slice(before).some((x) => x.kind === 'ACCOUNT_QUOTA'), lines().slice(before).map((x) => x.kind))

// 余额不足同时只记一条 noFuel（30 分钟去重），且事件名独立
A('noFuel 仍在、名字独立', lines().slice(before).some((x) => x.kind === 'onebot.noFuel'), lines().slice(before).map((x) => x.kind))

// 非余额错误：只记 turnError，不记 noFuel
const before2 = lines().length
ch.onSessionEvent(
  { header: { id: chat.sid } },
  { type: 'turn/end', data: { turn: 404, reason: { kind: 'error', error: { message: 'DeepSeek Messages transport failed', code: 'TRANSPORT' } } } },
)
const rec2 = lines().slice(before2).find((x) => x.kind === 'onebot.turnError')
A('传输错误也落 turnError', !!(rec2 && rec2.code === 'TRANSPORT'), lines().slice(before2))
A('非余额错误不记 noFuel', !lines().slice(before2).some((x) => x.kind === 'onebot.noFuel'), lines().slice(before2).map((x) => x.kind))

// 正常结束不刷审计
const before3 = lines().length
ch.onSessionEvent({ header: { id: chat.sid } }, { type: 'turn/end', data: { turn: 405, reason: { kind: 'completed' } } })
A('正常结束不记 turnError', !lines().slice(before3).some((x) => x.kind === 'onebot.turnError'), lines().slice(before3).map((x) => x.kind))

console.log('=== 审计字段（保留字段 / turnError 可搜）测试 ===')
let fail = 0
for (const [n, p, e] of ok) {
  console.log((p ? 'OK  ' : 'FAIL ') + n + (p ? '' : '   ' + JSON.stringify(e ?? null).slice(0, 200)))
  if (!p) fail++
}
console.log(fail ? ('失败 ' + fail) : ('全部通过 ' + ok.length + '/' + ok.length))
await new Promise((r) => setTimeout(r, 100))
process.exitCode = fail ? 1 : 0
