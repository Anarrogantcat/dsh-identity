// 模型调用：provider 说 Service is too busy 时自动重试一次
import { join } from 'node:path'
import { rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-test-llmretry'
try { rmSync(HOME, { recursive: true, force: true }) } catch {}
process.env.DSH_HOME = HOME
mkdirSync(HOME + '/profiles/desktop', { recursive: true })
writeFileSync(HOME + '/profiles/desktop/cordis.patch.yml', "- id: dsh-identity\n  config: {}\n", 'utf8')

const base = pathToFileURL(join(process.cwd(), 'lib')).href + '/'
const { ensureDirs } = await import(base + 'store.js')
const { collectStream } = await import(base + 'llmtext.js')
ensureDirs()

const ok = []
const T = (n, c, e) => ok.push([n, !!c, e])
const busy = { type: 'finish', reason: { kind: 'error', failure: { message: 'Service is too busy. Wait and retry.' } } }

// 1) 第一次 busy，第二次成功 → 自动重试
{
  let calls = 0
  const llm = {
    async *stream() {
      calls++
      if (calls === 1) { yield busy; return }
      yield { type: 'text-delta', text: '好的' }
      yield { type: 'finish', reason: { kind: 'stop' } }
      yield { type: 'usage', usage: { totalTokens: 12 } }
    },
  }
  const r = await collectStream(llm, { provider: 'p', model: 'm', prompt: 'x', kind: 'test' })
  T('busy 后自动重试成功', r.text === '好的' && calls === 2, { text: r.text, calls })
}

// 2) 两次都 busy → 不抛异常，返回空正文 + 保留 finish
{
  let calls = 0
  const llm = { async *stream() { calls++; yield busy } }
  const r = await collectStream(llm, { provider: 'p', model: 'm', prompt: 'x', kind: 'test' })
  T('连续 busy 只试两次', calls === 2 && r.text === '', { calls, text: r.text })
  T('finish 保留下来给日志用', /busy/i.test(String(r.finish)), r.finish)
}

// 3) 正常一次成功，不重试
{
  let calls = 0
  const llm = {
    async *stream() {
      calls++
      yield { type: 'text-delta', text: '嗯' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const r = await collectStream(llm, { provider: 'p', model: 'm', prompt: 'x', kind: 'test' })
  T('正常路径不重试', r.text === '嗯' && calls === 1, { calls })
}

// 4) 推理模型的思考过程也占输出 token：预算吃光时只有 max-tokens、正文为空。
//    这种情况要翻倍预算再跑一次（只加一次），否则小预算会让功能静默失效。
//    但正文已经有内容时不再重试，避免无意义花钱。
{
  let calls = 0
  const llm = { async *stream() { calls++; yield { type: 'finish', reason: { kind: 'max-tokens' } } } }
  const r = await collectStream(llm, { provider: 'p', model: 'm', prompt: 'x', kind: 'test' })
  T('max-tokens 空正文翻倍一次', calls === 2 && r.text === '', { calls })
}
{
  let calls = 0
  const llm = {
    async *stream() {
      calls++
      yield { type: 'text-delta', text: '说到一半' }
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    },
  }
  const r = await collectStream(llm, { provider: 'p', model: 'm', prompt: 'x', kind: 'test' })
  T('有正文时 max-tokens 不重试', calls === 1 && r.text === '说到一半', { calls })
}

// 5) provider 不支持 reasoningEffort: none → 去掉参数再试一次（别当模型失败）
{
  const seen = []
  let calls = 0
  const llm = {
    async *stream(req) {
      calls++
      seen.push(req.reasoningEffort === undefined ? '(none)' : req.reasoningEffort)
      if (calls === 1) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'does not support reasoning effort "none"', code: 'UNSUPPORTED_REASONING_EFFORT' } } }
        return
      }
      yield { type: 'text-delta', text: '好' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const r = await collectStream(llm, { provider: 'p', model: 'm', prompt: 'x', kind: 'test', reasoningEffort: 'none' })
  T('不支持 reasoningEffort 时去参数重试', r.text === '好' && seen.length === 2 && seen[1] === '(none)', { text: r.text, seen })
}

let bad = 0
for (const [n, good, e] of ok) { if (good) console.log('OK  ' + n); else { bad++; console.log('FAIL ' + n + '  ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
