// 模型能力层：多轮 / 工具调用 / 结构化输出 / 图文块 / 流式工具参数拼接
import { join } from 'node:path'
import { rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-test-llmcaps'
try { rmSync(HOME, { recursive: true, force: true }) } catch {}
process.env.DSH_HOME = HOME
mkdirSync(HOME + '/profiles/desktop', { recursive: true })
writeFileSync(HOME + '/profiles/desktop/cordis.patch.yml', '- id: dsh-identity\n  config: {}\n', 'utf8')

const base = pathToFileURL(join(process.cwd(), 'lib')).href + '/'
const { ensureDirs } = await import(base + 'store.js')
const L = await import(base + 'llmtext.js')
ensureDirs()

const ok = []
const T = (n, c, e) => ok.push([n, !!c, e])

// ① 图文内容块：图片在前、文本在后，图带 attachment
{
  const ref = { attachmentId: 'att-1', mediaType: 'image/png', bytes: 10, width: 4, height: 4 }
  const blocks = L.imageBlocks([ref], '看看这张')
  T('图文块顺序和结构', blocks.length === 2 && blocks[0].type === 'image' && blocks[0].attachment.attachmentId === 'att-1' && blocks[1].type === 'text' && blocks[1].text === '看看这张', blocks)
}

// ② 多轮：messages 原样传下去，不再包成单条 user
{
  let seen = null
  const llm = { async *stream(req) { seen = req; yield { type: 'text-delta', text: '好' } } }
  const r = await L.callModel(llm, {
    provider: 'p', model: 'm',
    messages: [
      { role: 'user', content: L.textBlocks('第一句') },
      { role: 'user', content: L.textBlocks('第二句') },
    ],
  })
  T('多轮 messages 原样透传', seen.messages.length === 2 && r.text === '好', { n: seen.messages.length })
}

// ③ 工具调用的流式参数要按 index 拼起来（name 只在第一帧出现）
{
  const llm = {
    async *stream() {
      yield { type: 'tool-call-delta', index: 0, id: 'call_1', name: 'get_time', argumentsDelta: '{"tz":' }
      yield { type: 'tool-call-delta', index: 0, id: 'call_1', argumentsDelta: '"Asia/Shanghai"}' }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    },
  }
  const r = await L.callModel(llm, { provider: 'p', model: 'm', prompt: '几点了' })
  const c = r.toolCalls[0]
  T('工具调用参数拼接', r.toolCalls.length === 1 && c.name === 'get_time' && c.arguments === '{"tz":"Asia/Shanghai"}', c)
}

// ④ 工具循环：模型要工具 → 执行 → 回结果 → 再要到答案
{
  let round = 0
  const llm = {
    async *stream() {
      round++
      if (round === 1) {
        yield { type: 'tool-call-delta', index: 0, id: 'c1', name: 'get_time', argumentsDelta: '{}' }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'text-delta', text: '现在是晚上九点' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const r = await L.chatWithTools(llm, {
    provider: 'p', model: 'm', prompt: '现在几点',
    tools: [{ name: 'get_time', description: '拿当前时间', parameters: { type: 'object', properties: {} } }],
    executor: async (name, args) => ({ name, echoed: args }),
  })
  T('工具循环执行并收尾', round === 2 && r.calls.length === 1 && r.calls[0].name === 'get_time' && /九点/.test(r.text), { round, calls: r.calls.length, text: r.text })
}

// ⑤ 工具执行抛错：不炸整轮，把失败回给模型
{
  let round = 0
  const llm = {
    async *stream() {
      round++
      if (round === 1) {
        yield { type: 'tool-call-delta', index: 0, id: 'c2', name: 'boom', argumentsDelta: '{}' }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'text-delta', text: '工具挂了，我直说' }
    },
  }
  const r = await L.chatWithTools(llm, { provider: 'p', model: 'm', prompt: 'x', tools: [{ name: 'boom', description: '会炸', parameters: {} }], executor: async () => { throw new Error('炸了') } })
  T('工具异常被兜住', r.calls.length === 1 && r.calls[0].isError === true && /直说/.test(r.text), r.calls)
}

// ⑥ 结构化输出：从 emit_result 的参数里取对象
{
  const llm = {
    async *stream() {
      yield { type: 'tool-call-delta', index: 0, id: 'c3', name: 'emit_result', argumentsDelta: '{"mood":"happy","score":' }
      yield { type: 'tool-call-delta', index: 0, id: 'c3', argumentsDelta: '7}' }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    },
  }
  const r = await L.chatJson(llm, {
    provider: 'p', model: 'm', prompt: '评价一下',
    schema: { type: 'object', properties: { mood: { type: 'string' }, score: { type: 'number' } }, required: ['mood', 'score'] },
  })
  T('结构化输出解析', r.ok && r.data && r.data.mood === 'happy' && r.data.score === 7, r.data)
}

// ⑦ 模型没走工具时，正文里的 JSON 也能捞出来（带代码围栏/前后废话）
{
  T('围栏 JSON', L.tryParseJson('```json\n{"a":1}\n```')?.a === 1)
  T('夹在废话里的 JSON', L.tryParseJson('好的，结果如下：{"a":2} 以上')?.a === 2)
  T('空值不炸', L.tryParseJson('') === undefined)
}

// ⑧ reasoning 单独收集，不算正文；finish 带 failure 详情
{
  const llm = {
    async *stream() {
      yield { type: 'reasoning-delta', text: '我在想' }
      yield { type: 'text-delta', text: '答案' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const r = await L.callModel(llm, { provider: 'p', model: 'm', prompt: 'x' })
  T('思考过程不进正文', r.text === '答案' && r.reasoning === '我在想', { text: r.text, reasoning: r.reasoning })
}

// ⑨ 推理模型的思考也算输出 token：预算吃光时正文为空（finish=max-tokens），应自动翻倍再来一次
{
  const caps = []
  let calls = 0
  const llm = {
    async *stream(req) {
      calls++
      caps.push(req.maxTokens)
      if (calls === 1) { yield { type: 'finish', reason: { kind: 'max-tokens' } }; return }
      yield { type: 'text-delta', text: '看到了' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const r = await L.callModel(llm, { provider: 'p', model: 'm', prompt: 'x', maxTokens: 200 })
  T('预算被思考吃光时自动翻倍', r.text === '看到了' && calls === 2 && caps[1] > caps[0], { calls, caps })
}

// ⑩ 默认思考强度由配置驱动（面板 integration.reasoningEffort），不传就跟随
{
  const seen = []
  const llm = { async *stream(req) { seen.push(req.reasoningEffort); yield { type: 'text-delta', text: 'ok' } } }
  L.setDefaultReasoningEffort('high')
  await L.callModel(llm, { provider: 'p', model: 'm', prompt: 'x' })
  L.setDefaultReasoningEffort('none')
  await L.callModel(llm, { provider: 'p', model: 'm', prompt: 'x' })
  T('默认思考强度可切', seen[0] === 'high' && seen[1] === 'none', seen)
  const before = L.getDefaultReasoningEffort()
  L.setDefaultReasoningEffort('瞎写的值')
  T('非法值不覆盖', L.getDefaultReasoningEffort() === before)
  L.setDefaultReasoningEffort('high')
}

let bad = 0
for (const [n, good, e] of ok) { if (good) console.log('OK  ' + n); else { bad++; console.log('FAIL ' + n + '  ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
