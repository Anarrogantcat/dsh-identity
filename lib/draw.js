/**
 * 本地 ComfyUI 生图（SD1.5 anything-v5）
 *
 * 角色设定参考社区二创「大肥鱼/鲸鱼娘」（CC BY-NC-SA 4.0，非商业用途）：
 *   大头短身（约 2.5 头身）、圆脸、深蓝紫→浅蓝渐变波浪长发、一根呆毛、蓝瞳、
 *   白色褶边头箍 + 蓝色小蝴蝶结、深蓝白长袖女仆裙、蓝色椭圆胸针、白色围裙上的鲸鱼图案、
 *   侧部鲸鳍状特征、白袜深蓝圆头鞋、鲸尾从身后伸出；清楚深色轮廓 + 柔和赛璐璐阴影。
 *   注意：饭碗不是固定道具；避免写实鼻梁、细腰长腿、过多碎发、荧光蓝、满身金饰。
 */
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { dirs, audit } from './store.js'
import { loadConfig } from './config.js'
import { ARCHS, archOfWorkflow, archOfModel, pickWorkflow, resolveBaseModel } from './basemodels.js'
import { trimPrompt } from './promptbudget.js'
import { parseBodyWords } from './bodywords.js'
import { pickCanvas } from './framing.js'
import { translatePrompt } from './translate.js'
import { upscaleImage } from './upscale.js'

export const BASE_PROMPT = 'masterpiece, best quality, 1girl, chibi, big head, 2.5 head proportion, round face, very long wavy hair, dark blue to light blue gradient hair, single ahoge, blue eyes, white frilled headband, small blue hair bow, blue whale-hood cloak with whale eyes on the hood, white fluffy trim, dark blue winter coat with snowflake and wave patterns, deep blue bow brooch, blue and white pom-pom hair ties, dark blue boots, whale tail behind body, cel shading, clean dark outline, soft colors'
export const BASE_NEGATIVE = '(worst quality, low quality:1.4), sharp nose, slim waist, long legs, many stray hair strands, neon blue, excessive gold ornaments, text, watermark, signature, extra limbs, bad hands'

// 必备负面：质量 / 解剖 / 手 / 文字水印 / 构图。所有风格、所有工作流都会追加（去重后拼接）。
// 注意不能放 photorealistic / 3d render —— 那是动漫挡专用的，塞进通用里会打死写实。
export const MUST_NEGATIVE = 'worst quality, low quality, jpeg artifacts, blurry, bad anatomy, deformed, disfigured, malformed limbs, bad proportions, extra limbs, missing limbs, multiple heads, two heads, bad hands, malformed hands, missing fingers, extra fingers, fused fingers, text, watermark, signature, username, logo, cropped, out of frame'

/** 把 add 里的词条按逗号去重追加到 base 后面（大小写不敏感） */
export function mergeNegative(base, add) {
  const seen = new Set(String(base || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))
  const extra = []
  for (const w of String(add || '').split(',')) {
    const k = w.trim().toLowerCase()
    if (!k || seen.has(k)) continue
    seen.add(k)
    extra.push(w.trim())
  }
  return [String(base || '').trim(), ...extra].filter(Boolean).join(', ')
}

const CHAR_RE = /(大肥鱼|鲸鱼娘|肥鱼|鱼鱼|鲸鱼)/

// 画面里有没有人：决定用人像前缀还是风景前缀（不再无脑补人，也不硬塞皮肤词）
// 短锚点：画「她自己」但带着场景/动作时用这个。两百多字的完整外形会把动作和场景挤没，
// 所以有场景时只留最能认出她的几笔（蓝渐变发、鲸鱼兜帽、尾巴）。
export const BASE_PROMPT_SHORT = '1girl, chibi, round face, very long wavy gradient blue hair, big blue eyes, blue whale-hood cloak with white fluffy trim, whale tail'

// 场景/动作词：命中就说明「她在做某事/在某地」，不是单纯立绘
export const SCENE_RE = /(在|坐|站|躺|蹲|趴|靠|电脑|键盘|街|房间|床|桌|窗|厨房|教室|公园|海边|沙滩|咖啡|雨|雪地|车|书|吃|喝|抱|拿|玩|写|打|看|睡|洗|穿|跑)/

const PERSON_RE = /(人|女|男|少女|女孩|男孩|她|他|大肥鱼|鲸鱼娘|本鱼|角色|模特|cos|全身|半身|肖像|背影|站|坐|躺|蹲|穿|抱|举|手|脸|胸|腿|眼|发)/

/**
 * 把「让人画的指令」清洗成「给模型看的画面描述」。
 * ① 剥掉 @xxx、「画一张/帮我画/生成一张」这类指令词和结尾的「的图」
 * ② 画图场景里的「你/你自己」就是指她，映射成角色名，才能命中角色设定
 * 纯物体/纯场景的描述不会被改动，也不会被塞人。
 */
// 中文动作/场景词 → 英文短语。QQ 侧没有可用模型，翻译一直没生效（caprun 不注入 llm），
// 结果是「画她在电脑前修 bug」只剩触发词那套形态，动作全丢。这里补英文等价词，不删用户原话。
const CN_SCENE_WORDS = [
  [/修\s*bug|改\s*bug|修漏洞|debug/i, 'debugging code'],
  // 「在电脑旁/前」不说坐也是坐着在用，姿势一起补上
  [/电脑|计算机/, 'sitting at a desk, typing on keyboard, computer screen'],
  [/键盘/, 'typing on keyboard'],
  [/屏幕|显示器/, 'monitor showing code'],
  [/代码/, 'code on screen'],
  [/书桌|桌子|桌前|桌边/, 'desk'],
  [/坐/, 'sitting'],
  [/站/, 'standing'],
  [/躺/, 'lying down'],
  [/趴/, 'lying on stomach'],
  [/睡/, 'sleeping'],
  [/喝|杯/, 'holding a cup'],
  [/吃|饭/, 'eating'],
  [/看书|读书|阅读/, 'reading a book'],
  [/雪地|雪中|下雪/, 'snowy ground, snowfall'],
  [/海边|沙滩|海/, 'seaside, ocean'],
  [/街道|街头|巷子/, 'street'],
  [/房间|卧室|室内/, 'indoor room'],
  [/咖啡(馆|厅)?/, 'cafe'],
  [/森林|树林/, 'forest'],
  [/夜景|霓虹/, 'neon night city'],
]

/** 从中文提示词里认出动作/场景，补一串英文等价词（只加不删） */
export function sceneWordsCn(text) {
  const s = String(text || '')
  const out = []
  for (const [re, en] of CN_SCENE_WORDS) if (re.test(s)) out.push(en)
  return out.join(', ')
}
export function sanitizeDrawPrompt(text) {
  let s = String(text ?? '').trim()
  if (!s) return ''
  const raw = s
  s = s.replace(/@\S+/g, ' ').trim()
  // 句中出现也算指令词（「大肥鱼，画一张…」整句进提示词会干扰画面）
  s = s.replace(/(帮我|给我|请|麻烦|能不能|可以)?\s*(画|绘制|生成)\s*(一\s*[张个幅]|一张|个|张|幅)\s*/g, ' ')
  // 开头的祈使句：「帮我画一张」「生成一张」「来张」
  s = s.replace(/^(帮我|给我|请|麻烦|能不能|可以|来)\s*/, '')
  s = s.replace(/^(画|绘制|生成|出|整|做|来)\s*(一\s*[张个幅]|一张|一个|张|幅)?\s*/, '')
  s = s.replace(/^(一\s*[张个幅]|一张|一个)\s*/, '')
  s = s.replace(/^(的|个)\s*/, '')
  // 结尾的「的图/的画面/的照片」
  s = s.replace(/[的之]\s*(图片|图|画面|照片|画)\s*$/i, '')
  // 「你」→ 角色名（只在她真的指代自己时）
  s = s.replace(/你自己|你本人/g, '大肥鱼')
  s = s.replace(/你(?=[在的正坐站趴躺蹲穿拿玩写打改看抱举])/g, '大肥鱼')
  s = s.replace(/(大肥鱼)[，,\s]*大肥鱼/g, '大肥鱼')
  s = s.replace(/\s+/g, ' ').replace(/\s*([，,、])\s*/g, '$1').replace(/([，,])\1+/g, '$1').replace(/^[，,\s]+|[，,\s]+$/g, '').trim()
  return s || raw
}

/** 她自己的设定图（self/refs 下的三视图）。画「她自己」时当图生图参照，比长提示词稳 */
export function pickSelfRef() {
  try {
    const dir = join(dirs.root, 'self', 'refs')
    const list = readdirSync(dir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
    if (!list.length) return ''
    // 优先单人正面图：三视图当图生图参照会把三视图原样复刻出来（踩过）
    const front = list.find((f) => /front/i.test(f))
    return join(dir, front || list[Math.floor(Math.random() * list.length)])
  } catch { return '' }
}

// ── 画风 ──
// 一个画风 = 提示词前后缀 + 采样参数（可选 ckpt / 尺寸）。都走本地 ComfyUI，不吃 API 额度。
const STYLES_PATH = fileURLToPath(new URL('../assets/comfyui/styles.json', import.meta.url))

/** 文本里带了画风词就认出来（0 token，纯规则） */
const STYLE_HINTS = {
  // 动漫默认走 Krea2 动漫专精底模（真赛璐璐）；旧的 SD1.5 anime 只留特殊说法兜底
  k2_anime_turbo: ['动漫', '动漫风', '二次元', '赛璐璐', 'anime', 'cel shading'],
  watercolor: ['水彩', 'watercolor'],
  pixel: ['像素', 'pixel', '8bit', '16bit'],
  flat: ['扁平', '海报风', '贴纸风', 'flat'],
  sketch: ['线稿', '铅笔', '素描', 'sketch'],
  krea2_hyperreal: ['超写实', 'hyperreal', 'hyper realistic', '皮肤细节'],
  realistic: ['写实', '真人', '照片', 'photoreal', 'realistic'],
  realistic_nsfw: ['nsfw', '涩图', '色图'],
  // Krea2 那几条常用风格，句子里的说法也认
  krea2_cinematic: ['电影级', '电影感', 'cinematic', '胶片', 'lomo', '景深'],
  krea2_anime2real: ['动漫转真人', '二次元转真人', 'anime to real'],
  krea2_guofeng: ['古风', '国风', '汉服', '工笔'],
  krea2_techwear: ['机能风', 'techwear', '机能'],
  krea2_mystic: ['暗黑', '神秘', 'mystic', '暗调'],
  krea2_velvet_myth: ['天鹅绒', '神话', 'velvet'],
  k2_anime: ['k2', 'k2 动漫', 'k2动漫'],
  anime: ['sd 动漫', 'sd动漫', 'sd1.5 动漫'],
}

function readStyleBook() {
  try { return JSON.parse(readFileSync(STYLES_PATH, 'utf8')) } catch { return { default: 'anime', styles: {} } }
}

/** 内置画风 + cfg.draw.styles 覆盖（同名的字段合并） */
export function loadStyleBook(cfg) {
  const book = readStyleBook()
  const out = { default: book.default || 'anime', styles: { ...(book.styles || {}) } }
  const extra = cfg?.draw?.styles
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) {
      if (!v || typeof v !== 'object') continue
      out.styles[k] = { ...(out.styles[k] || {}), ...v }
    }
  }
  if (cfg?.draw?.style && out.styles[cfg.draw.style]) out.default = String(cfg.draw.style)
  return out
}

/**
 * 解析一个画风。未知名字返回 null（调用方自己决定是报错还是回退默认）。
 * 返回 { name, label, desc, positive, negative, steps, cfg, sampler, scheduler, width, height, ckpt }
 */
export function resolveStyle(cfg, name) {
  const book = loadStyleBook(cfg)
  const key = String(name ?? '').trim()
  if (!key) return null
  const s = book.styles[key]
  if (!s) return null
  return {
    name: key,
    label: String(s.label || key),
    desc: String(s.desc || ''),
    positive: String(s.positive || '').trim(),
    positiveScene: String(s.positiveScene || '').trim(),
    negative: String(s.negative || '').trim(),
    steps: Number.isFinite(Number(s.steps)) ? Number(s.steps) : null,
    cfg: Number.isFinite(Number(s.cfg)) ? Number(s.cfg) : null,
    sampler: s.sampler ? String(s.sampler) : null,
    scheduler: s.scheduler ? String(s.scheduler) : null,
    width: Number.isFinite(Number(s.width)) ? Number(s.width) : null,
    height: Number.isFinite(Number(s.height)) ? Number(s.height) : null,
    ckpt: s.ckpt ? String(s.ckpt) : null,
    // 只有显式标了 ownBase 的风格（如动漫专精底模）才用它自己的底模，其余跟面板走
    ownBase: s.ownBase === true,
    workflow: s.workflow ? String(s.workflow) : null,
    replaceNegative: s.replaceNegative === true,
    nsfw: s.nsfw === true,
    // LoRA：字符串或 [{name, strength}]；只对同架构的底模有意义（SD1.5 的 LoRA 套 SD1.5）
    lora: Array.isArray(s.lora)
      ? s.lora.map((x) => (typeof x === 'string' ? { name: x, strength: 0.8 } : { name: String(x?.name || ''), strength: Number(x?.strength ?? 0.8) })).filter((x) => x.name)
      : (s.lora ? [{ name: String(s.lora), strength: 0.8 }] : []),
  }
}

/** 「用像素风画…」→ 'pixel'；没提就返回 '' */
export function detectStyle(cfg, text) {
  const t = String(text ?? '')
  if (!t) return ''
  const book = loadStyleBook(cfg)
  for (const [name, words] of Object.entries(STYLE_HINTS)) {
    if (!book.styles[name]) continue
    if (words.some((w) => t.toLowerCase().includes(w.toLowerCase()))) return name
  }
  return ''
}

/**
 * 组合（combo）：一串可叠加的 LoRA + 强度，和「风格」是两个轴。
 * 风格决定画法/氛围/工作流，组合决定身材、细节这类附加修饰。
 */
/** ComfyUI 队列情况：前面排了几张 */
export async function comfyQueue(cfg) {
  const base = String(cfg?.draw?.baseUrl || 'http://127.0.0.1:8188').replace(/\/$/, '')
  try {
    const j = await (await fetch(base + '/queue', { signal: AbortSignal.timeout(4000) })).json()
    const pending = Array.isArray(j?.queue_pending) ? j.queue_pending.length : 0
    const running = Array.isArray(j?.queue_running) ? j.queue_running.length : 0
    return { pending, running }
  } catch { return null }
}

/**
 * 失败诊断：从 ComfyUI 返回的报错里认出是哪一环坏了，给原因 + 该改什么。
 * 只认能确认的，认不出来就说不知道（别瞎猜）。
 */
export function diagnose(errText, ctx = {}) {
  const e = String(errText || '')
  const style = String(ctx.style || '')
  if (/dependency_cycle/i.test(e)) {
    return { cause: '工作流里的节点连成环了，一般是插 LoRA 插错了位置', fix: '去掉组合再试：发「#lora 清空」', auto: true }
  }
  if (/value_not_in_list/i.test(e)) {
    const m = e.match(/lora_name|ckpt_name|unet_name/)
    return { cause: '有个模型/LoRA 名字不在本机列表里（' + (m ? m[0] : '模型名') + '）', fix: '换成本机有的：发「#lora」看清单', auto: false }
  }
  if (/size mismatch|cap_embedder|mat1 and mat2 shapes|cannot be multiplied/i.test(e)) {
    return { cause: '架构装错了：' + (style || '这个风格') + ' 的模型和底模对不上（SD1.5 和 Krea2 不能混用）', fix: '换回同架构的风格：发「#风格」挑', auto: false }
  }
  if (/out of memory|OutOfMemory|CUDA error|allocation/i.test(e)) {
    return { cause: '显存不够了', fix: '关掉点别的程序，或者把张数降到 1（「#张数 1」）再试', auto: false }
  }
  if (/超时|timeout/i.test(e)) {
    return { cause: '等太久没出图，大概率是 ComfyUI 刚启动在加载模型', fix: '已经自动重试过；还不行就再发一次，第一张最慢', auto: false }
  }
  if (/ECONNREFUSED|fetch failed|连不上/i.test(e)) {
    return { cause: '本地 ComfyUI 没起来', fix: '它得先开着；开好再发一次', auto: false }
  }
  if (/下载图片失败|prompt_id/i.test(e)) {
    return { cause: '图画出来了但没取回来', fix: '再发一次，或者去 ComfyUI 的 output 目录看', auto: false }
  }
  return { cause: '我没认出具体是哪一环', fix: '把报错原样发我，或者先试「#lora 清空」「#去噪 0.55」', auto: false }
}

/** 出图后的质量自检：太小 / 太糊 时给一句提醒（不拦，只是提示） */
export function qualityHint(bytes, width, height) {
  const n = Number(bytes || 0)
  const px = Number(width || 0) * Number(height || 0)
  if (!n || !px) return ''
  const perMpx = n / (px / 1e6)
  if (perMpx < 55000) return '这张看着有点糊（细节少），可以试「#去噪 0.5」或者换个细节重的风格。'
  return ''
}

export function listCombos(cfg) {
  const map = cfg?.draw?.combos
  if (!map || typeof map !== 'object') return []
  return Object.entries(map).map(([name, list]) => ({
    name,
    count: Array.isArray(list) ? list.length : 0,
  }))
}

export function resolveCombo(cfg, name) {
  const key = String(name ?? '').trim()
  if (!key) return null
  const list = cfg?.draw?.combos?.[key]
  if (!Array.isArray(list) || !list.length) return null
  return list
    .map((x) => (typeof x === 'string' ? { name: x, strength: 0.8 } : { name: String(x?.name || ''), strength: Number(x?.strength ?? 0.8) }))
    .filter((x) => x.name)
}

/**
 * 句子里带「用体态组合画」这种，认出组合名
 * 组合名可以用 | 隔开同义词（如「古风|国风|汉服」），命中任意一个就算命中，返回完整键名
 */
export function detectCombo(cfg, text) {
  const t = String(text ?? '')
  if (!t) return ''
  for (const { name } of listCombos(cfg)) {
    const keys = String(name).split('|').map((x) => x.trim()).filter(Boolean)
    if (keys.some((k) => t.toLowerCase().includes(k.toLowerCase()))) return name
  }
  return ''
}

/**
 * 提示词归一：去重复 + 质量词去堆叠。
 * 用户自己写「8k, masterpiece, best quality」，风格前缀里也有一份，直接拼会重复喂给模型，
 * 既浪费 token 也容易把画面推到过饱和。这里按逗号切、忽略大小写去重，质量词最多留 QUALITY_CAP 个。
 */
const QUALITY_RE = /^(masterpiece|best quality|high quality|ultra detailed|highly detailed|8k|4k|2k|uhd|hdr|sharp focus|intricate details?|absurdres|highres|extremely detailed|insane details?|wallpaper|award winning|trending on artstation)$/i
const QUALITY_CAP = 3

export function normalizePrompt(text, { cap = QUALITY_CAP, userText = '', userFirst = true } = {}) {
  const keyOf = (seg) => seg.toLowerCase().replace(/\s+/g, ' ').replace(/^\(|\)$/g, '')
  const isQ = (seg) => QUALITY_RE.test(keyOf(seg))
  // 用户自己写的质量词先占位：本地生图不心疼 token，但词序该由用户说了算
  const userKeys = []
  if (userFirst && userText) {
    for (const raw of String(userText).split(',')) {
      const seg = raw.trim()
      if (!seg || !isQ(seg)) continue
      const k = keyOf(seg)
      if (!userKeys.includes(k)) userKeys.push(k)
    }
  }
  const quota = Math.max(0, cap - Math.min(cap, userKeys.length))
  const seen = new Set()
  const out = []
  let extraQuality = 0
  for (const raw of String(text ?? '').split(',')) {
    const seg = raw.trim()
    if (!seg) continue
    const key = keyOf(seg)
    if (seen.has(key)) continue
    if (isQ(seg)) {
      if (userKeys.includes(key)) { /* 用户的，直接留 */ }
      else if (extraQuality >= quota) continue
      else extraQuality += 1
    }
    seen.add(key)
    out.push(seg)
  }
  return out.join(', ')
}

/** 内置默认画风（cfg.draw.style 没设或名字写错时的兜底） */
export function defaultStyle(cfg) {
  return resolveStyle(cfg, loadStyleBook(cfg).default)
}

/** 给命令用：列出现有画风（带默认标记） */
function kindFromWorkflow(wf) {
  const s = String(wf || '')
  if (/krea2/i.test(s)) return 'Krea2'
  if (/zimage/i.test(s)) return 'Z-Image'
  return 'SD1.5'
}

export function listStyles(cfg) {
  const book = loadStyleBook(cfg)
  return Object.entries(book.styles).filter(([, s]) => !s?.hidden).map(([name, s]) => ({
    name,
    label: String(s?.label || name),
    desc: String(s?.desc || ''),
    isDefault: name === book.default,
    kind: kindFromWorkflow(s?.workflow),
  }))
}

/** 在工作流里按 class_type 找节点（txt2img 和 img2img 的节点 id 不一样，别写死） */
export function findNode(wf, classType) {
  for (const [id, node] of Object.entries(wf || {})) {
    if (node && node.class_type === classType) return { id, node }
  }
  return null
}

/**
 * 把画风叠到工作流上：正向/反向提示词 + 采样参数 + 可选底模。
 * 返回实际生效的字段，方便审计/测试。
 */
/** 把 LoRA 清单写进 rgthree 的 Power Lora Loader（双段模板用） */
export function setPowerLoras(wf, list) {
  const pl = Object.values(wf || {}).find((n) => n?.class_type === 'Power Lora Loader (rgthree)')
  if (!pl || !pl.inputs) return false
  for (const k of Object.keys(pl.inputs)) if (/^lora_\d+$/.test(k)) delete pl.inputs[k]
  const items = (Array.isArray(list) ? list : []).filter((x) => x && x.name).slice(0, 20)
  items.forEach((x, i) => {
    const nm = String(x.name).replace(/^krea2[\\/]/i, '')
    // 别加 'krea2\' 前缀：ComfyUI 的 lora 列表是平铺文件名，带前缀的名字不在列表里，
    // Power Lora Loader 会静默跳过 → 双段实际上一条 LoRA 都没挂上
    pl.inputs['lora_' + (i + 1)] = { on: true, lora: nm, strength: Number(x.strength) || 1, strengthTwo: null }
  })
  return true
}

export function applyStyle(wf, style, { negativeBase = BASE_NEGATIVE, hasPerson = true } = {}) {
  const applied = {}
  if (!wf || !style) return applied
  const sampler = findNode(wf, 'KSampler')
  const pos = sampler ? wf[String(sampler.node.inputs.positive?.[0])] : null
  const neg = sampler ? wf[String(sampler.node.inputs.negative?.[0])] : null
  // 画风前缀分两种：有人物时用人像那套（含 natural skin texture / 35mm / 浅景深），
  // 纯风景或物体时换成 positiveScene，否则风景会被拍成人脸特写。
  const stylePos = hasPerson ? style.positive : (style.positiveScene || style.positive)
  if (pos && stylePos) { pos.inputs.text = stylePos + (pos.inputs.text ? ', ' + pos.inputs.text : ''); applied.positive = true }
  if (neg) {
    const base = String(neg.inputs.text ?? negativeBase)
    neg.inputs.text = (style.negative && !style.replaceNegative) ? base + ', ' + style.negative : base
    applied.negative = true
  }
  // 必备负面：不看风格、不看模板，凡是采样器引用的负向节点都补一遍。
  // 双段/NSFW 模板没有 KSampler（只有 KSamplerAdvanced），所以这段不能只在上面那个 if 里跑。
  try {
    const negIds = new Set()
    for (const n of Object.values(wf || {})) {
      const ref = n?.inputs?.negative?.[0]
      if (ref) negIds.add(String(ref))
    }
    for (const id of negIds) {
      const node = wf[id]
      if (node?.inputs && typeof node.inputs.text === 'string') node.inputs.text = mergeNegative(node.inputs.text, MUST_NEGATIVE)
    }
    if (negIds.size) applied.negative = true
  } catch { /* 补不上不影响出图 */ }
  if (sampler) {
    const s = sampler.node.inputs
    if (style.steps) { s.steps = style.steps; applied.steps = style.steps }
    if (style.cfg) { s.cfg = style.cfg; applied.cfg = style.cfg }
    if (style.sampler) { s.sampler_name = style.sampler; applied.sampler = style.sampler }
    if (style.scheduler) { s.scheduler = style.scheduler; applied.scheduler = style.scheduler }
  }
  // 底模：SD1.5/SDXL 是 CheckpointLoaderSimple；Z-Image(NextDiT) 是 UNETLoader
  const ck = findNode(wf, 'CheckpointLoaderSimple')
  const un = ck ? null : findNode(wf, 'UNETLoader')
  if (style.ckpt) {
    if (ck) { ck.node.inputs.ckpt_name = style.ckpt; applied.ckpt = style.ckpt }
    else if (un) { un.node.inputs.unet_name = style.ckpt; applied.unet = style.ckpt }
  }
  const src = ck || un
  // LoRA：插在底模之后。SD 系的 LoraLoader 同时改 model/clip；
  // NextDiT 没有单独 clip 接口，用 LoraLoaderModelOnly，只接 model
  if (src && Array.isArray(style.lora) && style.lora.length) {
    const modelOnly = !ck
    const consumers = Object.entries(wf).filter(([id, n]) => id !== String(src.id) && n && n.inputs && Array.isArray(n.inputs.model) && String(n.inputs.model[0]) === String(src.id)).map(([id]) => id)
    let prevModel = [src.id, 0]
    let prevClip = [src.id, 1]
    let n = 90
    for (const l of style.lora) {
      const id = String(n++)
      const inputs = { model: prevModel, lora_name: l.name, strength_model: l.strength }
      if (!modelOnly) { inputs.clip = prevClip; inputs.strength_clip = l.strength }
      wf[id] = { class_type: modelOnly ? 'LoraLoaderModelOnly' : 'LoraLoader', inputs }
      prevModel = [id, 0]
      if (!modelOnly) prevClip = [id, 1]
    }
    // 重新接 model 的消费者：必须在建链之前把「谁吃底模」记下来，
    // 否则循环会把自己刚插的 LoraLoader 也当成消费者，接成环（400 dependency_cycle）
    for (const id of consumers) {
      if (wf[id] && wf[id].inputs) wf[id].inputs.model = prevModel
    }
    if (!consumers.length && sampler) sampler.node.inputs.model = prevModel
    if (!modelOnly) {
      for (const node of Object.values(wf)) {
        if (node && node.class_type === 'CLIPTextEncode') node.inputs.clip = prevClip
      }
    }
    applied.lora = style.lora.map((x) => x.name)
  }
  return applied
}

/**
 * 提示词组装：
 *   character=lock → 永远套角色底子
 *   character=free → 只按用户描述
 *   character=auto（默认）→ 用户提到了她（大肥鱼/鲸鱼娘…）才套角色底子
 *   style → 画风前缀（放在最前，权重最高）
 */
export function buildDrawPrompt(userText, { character = 'auto', style = null, qualityUserFirst = true, qualityCap = 3 } = {}) {
  const extra = String(userText ?? '').trim().replace(/\s+/g, ' ').slice(0, 2000)
  const head = style && style.positive ? style.positive : ''
  let base = ''
  if (character === 'lock') base = BASE_PROMPT
  else if (character !== 'free' && extra && CHAR_RE.test(extra)) base = SCENE_RE.test(extra) ? BASE_PROMPT_SHORT : BASE_PROMPT
  const parts = [head, base, extra].filter(Boolean)
  return normalizePrompt(parts.join(', '), { cap: qualityCap, userText: extra, userFirst: qualityUserFirst })
}

/** 是否直接出图（不进确认）：! 前缀 / confirmMode=off / smart 且短而明确 */
export function directMode(prompt, mode = 'always') {
  const p = String(prompt ?? '').trim()
  if (p.startsWith('!')) return { direct: true, why: 'bang' }
  if (mode === 'off') return { direct: true, why: 'off' }
  if (mode === 'smart' && p.length > 0 && p.length <= 30 && !/(参考|改成|像|风格|样子|模仿)/.test(p)) return { direct: true, why: 'smart' }
  return { direct: false, why: '' }
}

const BASE = 'http://127.0.0.1:8188'

async function up(timeoutMs = 3000) {
  try {
    const r = await fetch(BASE + '/system_stats', { signal: AbortSignal.timeout(timeoutMs) })
    return r.ok
  } catch { return false }
}

/**
 * 生图前要不要停语音（显存互斥）。
 * 语音没开就别去碰 WSL——画图本身跟 WSL 无关，以前每次生图都无条件 wsl pkill，
 * 看起来像"用 WSL 画图"，其实只是关 TTS。
 */
export function shouldStopVoice(cfg) {
  const v = cfg?.voice ?? {}
  // 默认不停语音：wsl 一动就闪黑框，而且每画一张杀一次语音也不合理
  if (cfg?.draw?.stopVoiceOnDraw !== true) return false
  if (v.enabled !== true) return false
  if (v.autoStart === false && !v.baseUrl && !v.voiceId) return false
  return true
}

/** 语音服务真的在跑吗？没配地址/连不上就当作没开，别去调 wsl 弄出黑框 */
async function voiceAlive(cfg) {
  const base = String(cfg?.voice?.baseUrl || '').trim()
  if (!base) return false
  const root = base.replace(/\/$/, '')
  for (const url of [root + '/health', root]) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(900) })
      if (r.status < 500) return true
    } catch { /* 继续试下一个 */ }
  }
  return false
}

/** 生图前按需停语音：只在语音服务确实在跑时才动 wsl（避免每次画图都闪 cmd 黑框） */
export async function maybeStopVoice(cfg) {
  if (!shouldStopVoice(cfg)) return false
  if (!(await voiceAlive(cfg))) return false
  return stopVoice(cfg)
}

/** 生图前停语音（显存互斥）；没开语音时直接返回 false */
export function stopVoice(cfg) {
  if (!shouldStopVoice(cfg)) return false
  try {
    const c = spawn('wsl', ['-d', 'Ubuntu', '-e', 'bash', '-lc', 'pkill -f tts_daemon.py || true'], { windowsHide: true, stdio: 'ignore', detached: true })
    c.unref?.()
    return true
  } catch { return false }
}

/** ComfyUI 候选安装目录：面板配置 > 环境变量 > 常见路径（含便携版） */
export function detectComfyRoots(cfg) {
  const out = []
  const push = (p) => { const s = String(p || '').trim(); if (s && !out.includes(s)) out.push(s) }
  push(cfg?.draw?.comfyRoot)
  push(process.env.COMFYUI_ROOT)
  const home = (() => { try { return require('node:os').homedir() } catch { return '' } })()
  for (const b of [
    'D:\\AI\\ComfyUI', 'D:\\ComfyUI', 'D:\\ComfyUI_windows_portable',
    'C:\\AI\\ComfyUI', 'C:\\ComfyUI', 'E:\\AI\\ComfyUI', 'E:\\ComfyUI', 'F:\\ComfyUI',
  ]) push(b)
  if (home) for (const b of [
    join(home, 'ComfyUI'), join(home, 'comfyui'),
    join(home, 'Desktop', 'ComfyUI'), join(home, 'Desktop', 'ComfyUI_windows_portable'),
    join(home, 'Documents', 'ComfyUI'),
  ]) push(b)
  return out
}

/** 认两种布局：独立部署 root/python/python.exe；便携版 root/python_embeded/python.exe 或 root/../python_embeded */
export function findComfyLayout(root) {
  const r = String(root || '')
  if (!r) return null
  const cands = [
    { py: join(r, 'python', 'python.exe'), main: join(r, 'ComfyUI', 'main.py'), cwd: join(r, 'ComfyUI') },
    { py: join(r, 'python_embeded', 'python.exe'), main: join(r, 'ComfyUI', 'main.py'), cwd: join(r, 'ComfyUI') },
    { py: join(r, '..', 'python_embeded', 'python.exe'), main: join(r, 'main.py'), cwd: r },
    { py: join(r, 'python', 'python.exe'), main: join(r, 'main.py'), cwd: r },
  ]
  for (const c of cands) { try { if (existsSync(c.py) && existsSync(c.main)) return c } catch { /* ignore */ } }
  // 固定布局都不对就往下探两层：有人装在 D:\AI\ComfyUI\ComfyUI 这种嵌套目录里
  try {
    const stack = [{ dir: r, d: 0 }]
    while (stack.length) {
      const { dir, d } = stack.pop()
      if (existsSync(join(dir, 'main.py'))) {
        for (const py of [
          join(dir, 'python', 'python.exe'),
          join(dir, '..', 'python', 'python.exe'),
          join(dir, '..', '..', 'python', 'python.exe'),
          join(dir, '..', 'python_embeded', 'python.exe'),
          join(dir, '..', '..', 'python_embeded', 'python.exe'),
        ]) {
          if (existsSync(py)) return { py, main: join(dir, 'main.py'), cwd: dir }
        }
      }
      if (d >= 2) continue
      let entries = []
      try { entries = readdirSync(dir, { withFileTypes: true }) } catch { continue }
      for (const e of entries) {
        if (!e.isDirectory()) continue
        if (/^(node_modules|\.git|models|output|input|venv|\.venv|__pycache__|temp|user)$/i.test(e.name)) continue
        stack.push({ dir: join(dir, e.name), d: d + 1 })
      }
    }
  } catch { /* 扫不动就算了 */ }
  return null
}

/** 最近一次探测结果，给上层做提示用 */
let lastComfyProbe = { tried: [], layout: null, error: '' }
export function comfyProbeInfo() { return lastComfyProbe }

async function ensureComfy(cfg, logger = console) {
  if (await up()) { lastComfyProbe = { tried: [], layout: null, error: '' }; return true }
  // 没在跑：挨个候选目录找可启动的布局（别人的安装路径未必跟这台机器一样）
  const tried = detectComfyRoots(cfg)
  let layout = null, root = ''
  for (const r of tried) { const l = findComfyLayout(r); if (l) { layout = l; root = r; break } }
  if (!layout) {
    lastComfyProbe = { tried, layout: null, error: 'not_found' }
    logger?.warn?.('[qqbot-refine] 找不到 ComfyUI：试过 ' + tried.join(' | '))
    return false
  }
  const { py, main, cwd } = layout
  lastComfyProbe = { tried, layout: root, error: '' }
  logger?.info?.('[qqbot-refine] 用这个 ComfyUI：' + root)
  try {
    const c = spawn(py, ['-s', main, '--port', '8188', '--listen', '127.0.0.1'], { cwd, windowsHide: true, stdio: 'ignore', detached: true })
    c.unref?.()
  } catch { return false }
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 2000))
    if (await up(2000)) return true
  }
  return false
}

const WF_PATH = fileURLToPath(new URL('../assets/comfyui/sd15_txt2img.json', import.meta.url))
function workflowPath(name = 'sd15_txt2img.json') { return fileURLToPath(new URL('../assets/comfyui/' + name, import.meta.url)) }

/** 生成一张图，返回本地路径 */

/** 把参考图上传到 ComfyUI（/upload/image），返回文件名 */
async function uploadImage(buf, name) {
  try {
    const form = new FormData()
    form.append('image', new Blob([buf], { type: 'image/png' }), name)
    form.append('overwrite', 'true')
    const r = await fetch(BASE + '/upload/image', { method: 'POST', body: form, signal: AbortSignal.timeout(30000) })
    if (!r.ok) return null
    const j = await r.json()
    return j?.name ? (j.subfolder ? j.subfolder + '/' + j.name : j.name) : null
  } catch { return null }
}

/** 取参考图字节：本地路径或 http(s) URL */
async function readRefBytes(ref) {
  const s = String(ref || '')
  if (!s) return null
  try {
    if (/^https?:/i.test(s)) {
      const r = await fetch(s, { signal: AbortSignal.timeout(20000) })
      if (!r.ok) return null
      return Buffer.from(await r.arrayBuffer())
    }
    const p = s.replace(/^file:\/\/\//, '')
    if (!existsSync(p)) return null
    return readFileSync(p)
  } catch { return null }
}
/** 画完释放 ComfyUI 显存（下次画会重新加载模型） */
/** 探活：ComfyUI 是否在跑 */
export async function pingComfy(cfg) {
  const base = String(cfg && cfg.draw && cfg.draw.serviceUrl ? cfg.draw.serviceUrl : BASE).replace(/\/$/, '')
  try {
    const r = await fetch(base + '/system_stats', { signal: AbortSignal.timeout(5000) })
    return { ok: r.ok, url: base }
  } catch (e) { return { ok: false, url: base, error: String(e?.message ?? e).slice(0, 80) } }
}

export async function freeComfy(cfg) {
  const base = String(cfg && cfg.draw && cfg.draw.serviceUrl ? cfg.draw.serviceUrl : BASE).replace(/\/$/, '')
  try {
    const r = await fetch(base + '/free', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(8000) })
    return r.ok
  } catch { return false }
}

/** 风格闸：提示词/参数/面板里都没风格，就该先问一句（纯函数，便于测试） */
export function styleGate(cfg, userText, opts = {}) {
  const d = cfg?.draw ?? {}
  const said = String(opts?.style ?? '').trim() || detectStyle(cfg, userText) || String(d.style ?? '').trim()
  const letAway = /随便|都行|你定|默认|看着办|随你/.test(String(userText ?? ''))
  if (d.askStyleWhenMissing === false || said || letAway) return { block: false }
  return {
    block: true,
    styles: listStyles(cfg).slice(0, 8).map((x) => x.label + '（' + x.kind + '）'),
  }
}

/** LoRA 名字 → 架构（读 lora-notes；没标就是空，空的不拦） */
let loraArchCache = null
export function loadLoraArchMap({ fresh = false } = {}) {
  if (loraArchCache && !fresh) return loraArchCache
  const map = new Map()
  try {
    const p = fileURLToPath(new URL('../assets/comfyui/lora-notes.json', import.meta.url))
    for (const n of JSON.parse(readFileSync(p, 'utf8'))) {
      if (n && n.name && n.name !== '__nsfw__' && n.arch) map.set(String(n.name), String(n.arch))
    }
  } catch { /* 读不到就不拦 */ }
  loraArchCache = map
  return map
}

/**
 * 合并多组 LoRA，顺手挡掉会打架的：
 *   架构不对（K2 的挂到 Z-Image 上）→ 跳过
 *   同名重复 → 后者覆盖（用户显式指定的优先于默认）
 *   超过 max 条 → 截断
 *   总强度超过 maxTotal → 等比缩，别把画面压糊
 */
// 动漫风格下必须让路的写实系 LoRA：皮肤质感 / 锐化 / 写实快照这几类会把画面拉回照片感，
// 跟赛璐璐打架。体型类（身材、胸部滑块）不在此列，动漫也要体型。
const REALISTIC_ONLY_LORA = /^(Hyperrealistic_v6_krea2|Detailer-KREA2|RealisticSnapshotKrea2|photoreal_epoch_10e9|getphatKrea2Reality|snofs_photoSlider|krea2_detail_slider)/i

/** 动漫挡：把写实系 LoRA 剔掉，其它（体型/组合）照留 */
export function dropRealisticLoras(list, styleName) {
  const arr = Array.isArray(list) ? list : []
  if (!/anime/i.test(String(styleName || ''))) return arr
  return arr.filter((x) => !REALISTIC_ONLY_LORA.test(String(x?.name || '')))
}

export function mergeLoras(entries, arch, { max = 16, maxTotal = 12 } = {}) {
  const kept = new Map()
  const skipped = []
  for (const raw of Array.isArray(entries) ? entries : []) {
    const name = String(raw?.name ?? '').trim()
    if (!name) continue
    const strength = Number(raw?.strength)
    const useStrength = Number.isFinite(strength) && strength !== 0 ? Math.max(-8, Math.min(8, strength)) : 0.7
    const entryArch = String(raw?.arch ?? '').trim()
    if (entryArch && arch && entryArch !== arch) { skipped.push({ name, why: '架构不符（' + entryArch + ' 的挂不到 ' + arch + '）' }); continue }
    kept.set(name, { name, strength: useStrength })
  }
  let list = Array.from(kept.values())
  if (list.length > max) {
    for (const x of list.slice(max)) skipped.push({ name: x.name, why: '超过 ' + max + ' 条上限' })
    list = list.slice(0, max)
  }
  // 滑块类（zoom 那种 ±8 的）单独算：它们不吃总强度配额，否则会被压没
  const isSlider = (x) => Math.abs(x.strength) > 1.5
  const normal = list.filter((x) => !isSlider(x))
  const total = normal.reduce((a, x) => a + Math.abs(x.strength), 0)
  if (total > maxTotal && total > 0) {
    const k = maxTotal / total
    list = list.map((x) => isSlider(x) ? x : ({ ...x, strength: Math.round(x.strength * k * 100) / 100 }))
  }
  return { list, skipped }
}

/** NSFW 关键词（本地判断，零成本）：只看要不要拦，不判断内容好坏 */
const NSFW_WORDS = /(nsfw|nude|naked|explicit|erotic|hentai|porn|sex|nipple|genital|topless|undress|色情|裸体|裸照|全裸|半裸|涩图|色图|做爱|性爱|性交|露出|私处|乳头|下体|无码)/i

/** 这次请求算不算 NSFW：提示词命中，或者挂了 NSFW 组的 LoRA */
export function wantsNsfw(text, loras = [], notes = null) {
  if (NSFW_WORDS.test(String(text ?? ''))) return { yes: true, why: '提示词' }
  const nsfwNames = new Set()
  try {
    const list = notes || JSON.parse(readFileSync(fileURLToPath(new URL('../assets/comfyui/lora-notes.json', import.meta.url)), 'utf8'))
    for (const n of list) if (n && n.group === 'NSFW（默认关）' && n.name) nsfwNames.add(String(n.name))
  } catch { /* 读不到就只按提示词判 */ }
  for (const l of Array.isArray(loras) ? loras : []) {
    if (nsfwNames.has(String(l?.name))) return { yes: true, why: 'LoRA「' + String(l.name).replace(/\.safetensors$/, '') + '」' }
  }
  return { yes: false }
}

/** 景别滑块对应的构图词：只在提示词本身没提构图时才补（提示词说要半身，就别硬拉全身） */
function frameWords(cfg, userText) {
  // 提示词里已经写了构图，一律听提示词的，滑块不插手
  const t = String(userText ?? '')
  if (/(全身|半身|特写|近景|远景|中景|胸像|大头|头像|上半身|下半身|大半身|小半身|full ?body|close[- ]?up|half[- ]?body|cowboy shot|upper body|whole body|wide shot|medium shot|portrait shot)/i.test(t)) {
    // 中文构图词模型不太吃得动，翻译成英文构图词放到前面
    if (/(特写|大头|脸部特写)/.test(t)) return 'close-up portrait, head and shoulders only'
    if (/(半身|上半身|胸像)/.test(t)) return 'half body shot, waist up, upper body visible'
    if (/(全身|立绘)/.test(t)) return 'full body shot, standing, entire figure in frame, head to toe fully visible, feet and shoes in frame, full length portrait, wide framing, camera pulled far back, no cropping'
    return ''
  }
  const d = cfg?.draw ?? {}
  const list = Array.isArray(d.combos?.[d.combo]) ? d.combos[d.combo] : []
  const hit = list.find((x) => /zoom_krea2/i.test(String(x?.name || '')))
  if (!hit) return ''
  const v = Number(hit.strength || 0)
  if (!Number.isFinite(v) || v === 0) return ''
  if (v <= -7) return 'extreme wide shot, full body visible, small figure in the frame, showing entire body head to toe'
  if (v <= -4) return 'full body shot, whole body visible from head to toe, wide shot, full length figure'
  if (v >= 6) return 'close-up portrait, head and shoulders only, face fills the frame'
  if (v >= 3) return 'upper body shot, chest up, medium shot'
  return ''
}
export async function generate(cfg, userText, opts = {}, logger = console) {
  const d = cfg?.draw ?? {}
  const base = String(d.serviceUrl || BASE).replace(/\/$/, '')
  if (d.enabled === false) return { ok: false, error: '生图没开（draw.enabled）' }
  // 没提风格词、也没设面板默认风格时，不许闷头就用内置默认画 —— 先问一句用哪种
  // 「随便/你定/默认」这类放手词除外；图生图同样适用（改图也得先说风格）
  // NSFW 总开关：命中关键词或挂了 NSFW 组 LoRA，而开关是关的 → 直接拒，不浪费一次出图
  try {
    if (d.nsfw !== true) {
      // 把默认 LoRA + 当前组合 + 本次显式指定的都算进去，否则挂了 NSFW 组 LoRA 也查不到
      const comboList = Array.isArray(d.combos?.[d.combo]) ? d.combos[d.combo] : []
      const cand = [...(Array.isArray(d.defaultLoras) ? d.defaultLoras : []), ...comboList, ...(Array.isArray(opts?.lora) ? opts.lora : [])]
      const hit = wantsNsfw(userText, cand, null)
      if (hit.yes) {
        try { audit('draw.nsfwBlocked', { why: hit.why }) } catch { /* ignore */ }
        return { ok: false, code: 'nsfw_off', error: '这次内容要主人在面板把「生图 · NSFW」打开才能画（命中：' + hit.why + '）' }
      }
    }
  } catch { /* 判定失败就放行，别卡死 */ }
  try {
    const gate = styleGate(cfg, userText, opts)
    if (gate.block) {
      return {
        ok: false,
        code: 'need_style',
        error: '没说用哪种风格，先问一句再画（用户说「随便/默认」就直接用内置默认）',
        styles: gate.styles,
      }
    }  } catch { /* 判定失败就放行，别把生图卡死 */ }
  await maybeStopVoice(cfg)
  if (!(await ensureComfy(cfg, logger))) {
    const probe = comfyProbeInfo()
    return { ok: false, code: 'comfy_unavailable', error: probe.error === 'not_found'
      ? '这台机器没找到 ComfyUI（试了 ' + probe.tried.length + ' 个常见位置）。装了的话把设置里 draw.comfyRoot 指到它的目录，或设环境变量 COMFYUI_ROOT'
      : 'ComfyUI 起不来（' + (probe.layout || '路径不明') + '）' }
  }
  // 有参考图 → 图生图；没有 → 文生图
  let wf
  const refRaw = opts?.ref || (typeof opts === 'string' ? opts : '')
  const refBuf = refRaw ? await readRefBytes(refRaw) : null
  const uploaded = refBuf ? await uploadImage(refBuf, 'ref-' + Date.now() + '.png') : null
  // 画风：显式指定 > 句子里带的（用像素风画…）> 面板默认 > 内置默认
  const wanted = [opts?.style, detectStyle(cfg, userText), d.style].map((x) => String(x ?? '').trim()).filter(Boolean)
  let style = null
  for (const n of wanted) { style = resolveStyle(cfg, n); if (style) break }
  if (!style) style = resolveStyle(cfg, loadStyleBook(cfg).default)
  // 工作流跟着架构走：画风自带的那套，或者面板/命令里固定下来的底模说了算。
  // 底模和架构是绑死的，换底模必须同时换工作流（sd15 / zimage / krea2 三条各一份）
  const bm = resolveBaseModel(d.baseModel)
  const styleWf = style?.workflow || 'sd15_txt2img.json'
  const styleArchKey = archOfWorkflow(styleWf) || 'sd15'
  const wfArch = bm ? bm.arch : styleArchKey
  // 架构被底模换掉了：画风那套采样参数、尺寸、LoRA 全不适用，用该架构的默认值顶上
  const archSwapped = !!bm && bm.arch !== styleArchKey
  if (bm) {
    // 画风自己带的底模优先（同一架构内才认）：这样「动漫」能真的切到动漫专精底模，
    // 而不是被面板的默认底模盖掉。面板的 baseModel 仍然是其它所有请求的默认。
    const styleCk = String(style?.ckpt || '').trim()
    const ownCk = style?.ownBase === true && styleCk && styleCk.toLowerCase() !== String(bm.name || '').toLowerCase() && archOfModel(styleCk) === bm.arch
    if (archSwapped) {
      const dft = (ARCHS[wfArch] || ARCHS.sd15).defaults
      style = { ...style, ckpt: ownCk ? styleCk : bm.name, steps: dft.steps, cfg: dft.cfg, sampler: dft.sampler, scheduler: dft.scheduler, width: dft.width, height: dft.height, lora: [] }
    } else {
      style = { ...style, ckpt: ownCk ? styleCk : bm.name }
    }
  }
  const wfFile = pickWorkflow(wfArch, { withRef: !!uploaded })
  try { wf = JSON.parse(readFileSync(workflowPath(wfFile), 'utf8')) } catch (e) { return { ok: false, error: '读不到工作流 ' + wfFile + '：' + String(e?.message ?? e).slice(0, 80) } }
  // NSFW 专用双段工作流（reference: Krea2 hires 两段采样）。命中 NSFW 且开关没关 → 整包替换，
  // 底模、LoRA、采样器全部以模板为准，不再叠加默认 LoRA（模板里已经配好）。
  let usedNsfwWf = false
  let usedHiresWf = false
  let usedPhotoWf = false
  let nsfwScale = 1
  let nsfwUpscale = null
  // 单段强制：这个必须在 try 外面声明，下面几个分支都要用它（之前声明在 try 里面，
  // 外面引用会抛 ReferenceError，被 catch 吞掉 → 双段永远走不到，静默退回单段）
  const forceSingle = opts?.single === true
  try {
    // NSFW 总开关一开，就整条走无限制的 NSFW 双段工作流，不再看提示词里有没有 NSFW 词
    if (cfg?.draw?.nsfw === true && cfg?.draw?.nsfwHires !== false && !uploaded && !forceSingle) {
      const tpl = JSON.parse(readFileSync(workflowPath('krea2_nsfw_hires.json'), 'utf8'))
      const adv = Object.values(tpl).filter((n) => n?.class_type === 'KSamplerAdvanced')
      if (adv.length) {
        wf = tpl
        usedNsfwWf = true
        try {
          nsfwUpscale = Object.values(tpl).find((n) => n?.class_type === 'LatentUpscaleBy') || null
          nsfwScale = Math.max(1, Number(nsfwUpscale?.inputs?.scale_by) || 1)
        } catch { nsfwUpscale = null; nsfwScale = 1 }
      }
    }
  } catch { /* 模板坏了就退回普通流程 */ }
  // krea2 普通图也走双段（LoRA 按 defaultLoras 填进 Power Lora Loader）
  try {
    if (!usedNsfwWf && wfArch === 'krea2' && !uploaded && cfg?.draw?.hires !== false && !forceSingle) {
      const tpl2 = JSON.parse(readFileSync(workflowPath('krea2_hires.json'), 'utf8'))
      if (Object.values(tpl2).some((n) => n?.class_type === 'KSamplerAdvanced')) { wf = tpl2; usedHiresWf = true }
    }
  } catch { /* 没有通用模板就保持单段 */ }
  // krea2 写实双段（照片那条）：8 步出底图 → 1.5 倍潜伏放大 → 4 步精修 → 校色 → 分块重绘。
  // 模板带 UltimateSDUpscale 才算这条，没这个文件就退回上面的通用双段。
  try {
    if (!usedNsfwWf && wfArch === 'krea2' && !uploaded && !forceSingle && d.photoHires !== false) {
      const tpl3 = JSON.parse(readFileSync(workflowPath('krea2_photo_hires.json'), 'utf8'))
      if (Object.values(tpl3).some((n) => n?.class_type === 'UltimateSDUpscale')) { wf = tpl3; usedHiresWf = true; usedPhotoWf = true }
    }
  } catch { /* 没有照片模板就用通用双段 */ }
  if (usedNsfwWf) usedHiresWf = true
  let charTriggered = false
  // 画「她自己」时自动叠角色 LoRA，并且用触发词锁形象（不用再堆两百字外形描述）。
  // SD1.5 走 characterLora；Krea2 走 characterLoraKrea2（合集 LoRA 需要触发词选人）。
  try {
    const charHit = /(大肥鱼|鲸鱼娘|本鱼|你自己|画你)/.test(String(userText || ''))
    const isSd15 = wfArch === 'sd15'
    const charLora = String((isSd15 ? d.characterLora : (d.characterLoraKrea2 || d.characterLora)) || '').trim()
    const trigger = String((isSd15 ? '' : (d.characterTrigger || ''))).trim()
    if (charLora && charHit && !(style.lora || []).some((x) => String(x.name).toLowerCase() === charLora.toLowerCase())) {
      const strength = Math.max(0, Math.min(1.5, Number(d.characterStrength ?? 0.85)))
      style = { ...style, lora: [{ name: charLora, strength }, ...(style.lora || [])] }
      // 触发词排在提示词最前面，合集 LoRA 靠它认出是哪一个
      if (trigger) { userText = trigger + ', ' + String(userText || ''); charTriggered = true }
    }
  } catch { /* ignore */ }

  // 组合：显式 > 句子里带的 > 面板默认。只对 Krea2 风格生效（组合里的 LoRA 都是 Krea2 的）
  try {
    const comboName = String(opts?.combo || detectCombo(cfg, userText) || d.combo || '').trim()
    const comboList = resolveCombo(cfg, comboName)
    if (comboList && comboList.length) {
      const isKrea2 = wfArch === 'krea2'
      if (isKrea2) {
        style = { ...style, lora: [...(style.lora || []), ...comboList] }
        var comboApplied = comboName
      } else {
        try { audit('draw.comboSkip', { combo: comboName, workflow: String(style?.workflow || '').slice(0, 40) }) } catch { /* ignore */ }
      }
    }
  } catch { /* ignore */ }

  // NSFW 默认关：画风自己标了 nsfw，还得主人把 draw.nsfw 打开
  if (style?.nsfw && cfg?.draw?.nsfw !== true) return { ok: false, error: '这个画风要主人在面板把「生图 · NSFW」打开才能用' }
  // 画布优先级：本次显式指定 > 按提示词判断构图 > 面板设置
  let canvas = { width: Math.max(256, Math.min(2560, Number(style?.width ?? d.width ?? 512))), height: Math.max(256, Math.min(2560, Number(style?.height ?? d.height ?? 768))), why: '' }
  try {
    if (!opts?.width && !opts?.height && d.autoCanvas !== false) {
      canvas = pickCanvas(userText, { longEdge: Number(d.canvasLongEdge) || 2048 })
    }
  } catch { /* 判断失败就用面板值，别卡出图 */ }
  let width = opts?.width ? Math.max(256, Math.min(2560, Number(opts.width))) : canvas.width
  let height = opts?.height ? Math.max(256, Math.min(2560, Number(opts.height))) : canvas.height
  if (usedHiresWf && !opts?.width && !opts?.height) {
    const r32 = (n) => Math.max(256, Math.min(2560, Math.round(n / 32) * 32))
    width = r32(canvas.width)
    height = r32(canvas.height)
  }
  // 照片双段照作者那张表来：初始约 1MP，×1.5（第二段前）×1.95（SD 放大）≈ 9MP 出图。
  // 不套我们的 2K 上限，只按比例把初始尺寸归到 1MP，构图比例不动
  if (usedPhotoWf) {
    const r32p = (n) => Math.max(256, Math.round(n / 32) * 32)
    const k = Math.sqrt(1000000 / Math.max(1, width * height))
    width = r32p(width * k)
    height = r32p(height * k)
  }
  // 放大节点：大图直出就关掉（scale 1.0）；小图（≤1K）保留模板原值，走「先小后放大再精修」的原版双段
  if (usedHiresWf) {
    const smallStart = Math.max(width, height) <= 1280
    const upNode = nsfwUpscale || Object.values(wf).find((n) => n?.class_type === 'LatentUpscaleBy')
    if (upNode && upNode.inputs) {
      const orig = Math.max(1, Number(upNode.inputs.scale_by) || 1.5)
      upNode.inputs.scale_by = smallStart ? orig : 1.0
    }
  }
  const charMode = String(d.character ?? 'auto')
  const samplerNode = findNode(wf, 'KSampler')
  const advNodes = usedHiresWf ? Object.values(wf).filter((n) => n?.class_type === 'KSamplerAdvanced') : []
  const latentNode = usedHiresWf ? Object.values(wf).find((n) => n?.class_type === 'EmptyLatentImage') : null
  const advFirst = advNodes[0] || null
  const posNode = usedHiresWf
    ? (advFirst ? wf[String(advFirst.inputs.positive?.[0])] : null)
    : (samplerNode ? wf[String(samplerNode.node.inputs.positive?.[0])] : null)
  const negNode = usedHiresWf
    ? (advFirst ? wf[String(advFirst.inputs.negative?.[0])] : null)
    : (samplerNode ? wf[String(samplerNode.node.inputs.negative?.[0])] : null)
  if (latentNode && usedHiresWf) { latentNode.inputs.width = width; latentNode.inputs.height = height; latentNode.inputs.batch_size = Math.max(1, Math.min(4, Number(d.batch ?? 1))) }
  if (uploaded) {
    wf['1'].inputs.image = uploaded
    if (samplerNode) samplerNode.node.inputs.denoise = Math.max(0.15, Math.min(0.9, Number(d.refDenoise ?? 0.4)))
  }
  // 提示词按架构裁到 token 预算里：SD1.5 的 CLIP 只有 77 token，超了会被静默截断
  let budget = { dropped: [], est: 0, limit: 0, trimmed: false }
  // 中文短描述可选翻英文：翻不了（没额度/出错）就原样用中文
  // 先把「画一张…的图」这类指令剥掉，再决定要不要翻译：翻译器看到指令词也会跟着翻
  let promptText = sanitizeDrawPrompt(userText)
  // 中文动作/场景补英文等价词（翻译没 llm 时也能画对动作）
  try { const sw = sceneWordsCn(promptText); if (sw && promptText.indexOf(sw) < 0) promptText = sw + ', ' + promptText } catch { /* 补不上就算了 */ }
  let translated = null
  try {
    const t = await translatePrompt(opts?.llm ?? null, cfg, promptText, logger)
    if (t.translated) { promptText = t.text; translated = t }
  } catch { /* 翻译失败，用原文 */ }
  if (posNode) {
    const frame = frameWords(cfg, userText)
    const fullPrompt = [frame, buildDrawPrompt(promptText, { character: charTriggered ? 'free' : charMode, qualityUserFirst: d.qualityUserFirst, qualityCap: d.qualityCap })].filter(Boolean).join(', ')
    budget = trimPrompt(fullPrompt, wfArch)
    posNode.inputs.text = budget.text
    if (budget.trimmed) {
      try { audit('draw.promptTrim', { arch: wfArch, est: budget.est, limit: budget.limit, dropped: budget.dropped.slice(0, 12).map((x) => String(x).slice(0, 40)) }) } catch { /* ignore */ }
    }
  }
  // 有些工作流（Krea2）自带更合适的负向词，别把 SD 那套「realistic」塞进去打架
  if (negNode) negNode.inputs.text = style?.replaceNegative && style?.negative ? style.negative : String(d.negative || BASE_NEGATIVE)
  if (negNode && d.extraNegative) negNode.inputs.text = String(negNode.inputs.text || '') + ', ' + String(d.extraNegative)
  // 组合自带的反向词（比如「湿身」把乳白压掉）
  if (negNode) {
    const comboNeg = String((d.comboNegatives || {})[String(d.combo || '')] || '').trim()
    if (comboNeg) negNode.inputs.text = String(negNode.inputs.text || '') + ', ' + comboNeg
  }
  // 水：底模对「雨 / 湿 / 淋」的默认理解是乳白黏稠的液体（裸底模、零 LoRA 也这样，负面压不掉）。
  // 唯一有效的办法是在正面把「这是透明的水」说清楚，所以命中水词就自动补一句，同时把乳白压住。
  try {
    const WATER_RE = /雨|湿|淋|水珠|浴|泳/
    if (WATER_RE.test(String(userText || '')) && d.waterGuard !== false) {
      if (posNode) {
        const t = String(posNode.inputs.text || '')
        if (!/clear water/i.test(t)) posNode.inputs.text = [t, 'clear water, transparent droplets'].filter(Boolean).join(', ')
      }
      if (negNode) {
        const t = String(negNode.inputs.text || '')
        if (!/creamy/i.test(t)) negNode.inputs.text = [t, 'creamy, milky, white liquid, viscous fluid'].filter(Boolean).join(', ')
      }
    }
  } catch { /* 补词失败不影响出图 */ }
  if (!uploaded) {
    const latent = findNode(wf, 'EmptyLatentImage') || findNode(wf, 'EmptySD3LatentImage')
    if (latent) { latent.node.inputs.width = width; latent.node.inputs.height = height }
  }
  let seedUsed = 0
  if (usedHiresWf && advNodes.length) {
    // 模板自带双段采样参数；只换种子，其余（步数/采样器/切分步）一律照模板
    const fixedN = Number(d.seed ?? 0)
    seedUsed = Number.isFinite(fixedN) && fixedN > 0 ? Math.floor(fixedN) : Math.floor(Math.random() * 2147483000)
    for (const n of advNodes) n.inputs.noise_seed = seedUsed
  }
  if (samplerNode) {
    // 照片双段里的 KSampler 是「第二段精修」，步数是模板定的（4 步），别拿画风的 steps 盖掉
    if (!usedPhotoWf) samplerNode.node.inputs.steps = Math.max(8, Math.min(50, Number(style?.steps ?? d.steps ?? 22)))
    const fixedSeed = Number(d.seed ?? 0)
    seedUsed = Number.isFinite(fixedSeed) && fixedSeed > 0 ? Math.floor(fixedSeed) : Math.floor(Math.random() * 2147483000)
    samplerNode.node.inputs.seed = seedUsed
  }
  // 照片双段：终段放大照模板的 1.95，不收敛、不跳过（作者的表就是按 9MP 出图设计的）
  let photoFinal = null
  if (usedPhotoWf) {
    const usdu = Object.values(wf).find((n) => n?.class_type === 'UltimateSDUpscale')
    if (usdu) usdu.inputs.seed = seedUsed
    const latNode = Object.values(wf).find((n) => n?.class_type === 'LatentUpscaleBy')
    const latScale = Math.max(1, Number(latNode?.inputs?.scale_by) || 1.5)
    const usduScale = Math.max(1, Number(usdu?.inputs?.upscale_by) || 1.95)
    photoFinal = {
      width: Math.round(width * latScale * usduScale),
      height: Math.round(height * latScale * usduScale),
    }
  }
  // 默认 LoRA + 本次选的 + 提示词里的身体词；合并时挡掉：架构不符 / 重复 / 超条数上限 / 总强度爆表
  let autoBody = []
  if (usedNsfwWf) {
    // NSFW 模板自带一组 LoRA（含绕过滤那两条）。面板里的 defaultLoras 是主人调的基线，
    // 以前这里直接跳过 → 面板怎么调都不生效。改成两边合并：模板在前，面板在后，去重后一起填。
    try {
      const archMap = loadLoraArchMap()
      const mk = (x) => ({ name: x?.name, strength: x?.strength, arch: archMap.get(String(x?.name)) || '' })
      const pl = Object.values(wf).find((n) => n?.class_type === 'Power Lora Loader (rgthree)')
      const tpl = []
      if (pl?.inputs) {
        for (const [k, v] of Object.entries(pl.inputs)) {
          if (!/^lora_\d+$/.test(k) || !v || !v.on || !v.lora) continue
          const nm = String(v.lora).replace(/^krea2[\\/]/i, '')
          // 写实快照交给画风（现在用 V2），模板里那份 V1 不要，否则两代同时挂
          if (/^RealisticSnapshotKrea2\./i.test(nm)) continue
          tpl.push(mk({ name: nm, strength: v.strength }))
        }
      }
      const dft = (Array.isArray(d.defaultLoras) ? d.defaultLoras : []).map(mk)
      const stl = (Array.isArray(style?.lora) ? style.lora : []).map(mk)
      const merged = mergeLoras(dropRealisticLoras([...tpl, ...dft, ...stl], style?.name), 'krea2')
      if (merged.list.length) setPowerLoras(wf, merged.list)
      style = { ...style, lora: [] }
    } catch { /* 填不进就用模板原样 */ }
  } else if (usedHiresWf) {
    // 通用双段模板：LoRA 由面板配置填进去
    try {
      const archMap = loadLoraArchMap()
      const mk0 = (x) => ({ name: x?.name, strength: x?.strength, arch: archMap.get(String(x?.name)) || '' })
      const dft = (Array.isArray(d.defaultLoras) ? d.defaultLoras : []).map(mk0)
      const stl = (Array.isArray(style?.lora) ? style.lora : []).map(mk0)
      const merged = mergeLoras(dropRealisticLoras([...dft, ...stl], style?.name), 'krea2')
      if (merged.list.length) setPowerLoras(wf, merged.list)
      // LoRA 已经全填进 Power Lora Loader 了，清空 style.lora，
      // 否则 applyStyle 还会再插一串 LoraLoaderModelOnly，画风那条会叠两遍
      style = { ...style, lora: [] }
    } catch { /* 填不进就用模板原样 */ }
  } else
  try {
    const archMap = loadLoraArchMap()
    const mk = (x) => ({ name: x?.name, strength: x?.strength, arch: archMap.get(String(x?.name)) || '' })
    const defaults = (Array.isArray(d.defaultLoras) ? d.defaultLoras : []).map(mk)
    const picked = (Array.isArray(style?.lora) ? style.lora : []).map(mk)
    // NSFW 专用组：只在命中 NSFW 时追加，平时不挂（免得画风景也带上）；同名去重
    try {
      const nList = (Array.isArray(d.nsfwLoras) ? d.nsfwLoras : []).map(mk)
      if (nList.length) {
        const hitN = wantsNsfw(userText, [...defaults, ...picked], null)
        if (hitN.yes) {
          const have = new Set([...defaults, ...picked].map((x) => String(x?.name || '')))
          const add = nList.filter((x) => x?.name && !have.has(String(x.name)))
          if (add.length) {
            picked.push(...add)
            try { audit('draw.nsfwLora', { n: add.length }) } catch { /* ignore */ }
          }
        }
      }
    } catch { /* 失败就不加，别影响出图 */ }
    // 提示词里的身体词 → 自动补滑块；默认/组合/手动已经覆盖的维度一律让路
    try {
      const auto = parseBodyWords(userText, { skip: [...defaults, ...picked].map((x) => x?.name) })
      if (auto.loras.length) {
        autoBody = auto.matched
        picked.push(...auto.loras.map(mk))
        try { audit('draw.autoBody', { arch: wfArch, matched: auto.matched }) } catch { /* ignore */ }
      }
    } catch { /* 解析失败就不加，别影响出图 */ }
    // 全身像：反向压掉裁切和大头，不然模型老把头切出画面
    if (/(全身|立绘|full ?body|whole ?body)/i.test(String(userText ?? ''))) {
      try {
        const negN = Object.entries(wf || {}).find(([, n]) => n?.class_type === 'CLIPTextEncode' && n?.inputs?.text && /(worst|lowres|bad anatomy|deformed|watermark)/i.test(String(n.inputs.text)))
        if (negN) negN[1].inputs.text = String(negN[1].inputs.text || '') + ', cropped, out of frame, cut off head, headless, close-up, portrait crop, missing feet, zoomed in'
      } catch { /* ignore */ }
    }
        const merged = mergeLoras(dropRealisticLoras([...defaults, ...picked], style?.name), wfArch)
    if (merged.list.length) style = { ...style, lora: merged.list }
    if (merged.skipped.length) {
      try { audit('draw.loraSkip', { arch: wfArch, skipped: merged.skipped.slice(0, 6) }) } catch { /* ignore */ }
    }
  } catch { /* 合并失败就按原样画 */ }
  // 画面里有没有人：决定了正向前缀用人像那套还是风景那套
  const hasPerson = PERSON_RE.test(String(promptText || userText || '')) || charMode === 'lock'
  const applied = applyStyle(wf, style, { hasPerson })
  // 模板里硬编码的 LoRA 名带 'krea2\' 目录前缀，而 ComfyUI 的 lora 列表是平铺文件名：
  // 带前缀的名字不在列表里 → Power Lora Loader 静默跳过，图照出但一条 LoRA 都没挂。
  // 提交前统一把前缀剥掉（只动 lora 文案，不碰 unet / vae / clip 的名字）。
  try {
    for (const n of Object.values(wf || {})) {
      const ins = n?.inputs
      if (!ins) continue
      for (const k of Object.keys(ins)) {
        if (/^(unet_name|ckpt_name|vae_name|clip_name)$/.test(k)) continue
        const v = ins[k]
        if (typeof v === 'string' && /^krea2[\\/]/i.test(v)) {
          ins[k] = v.replace(/^krea2[\\/]/i, '')
        } else if (v && typeof v === 'object' && typeof v.lora === 'string' && /^krea2[\\/]/i.test(v.lora)) {
          v.lora = v.lora.replace(/^krea2[\\/]/i, '')
        }
      }
    }
  } catch { /* 剥不动就算了，别影响出图 */ }
  let promptId = ''
  try {
    const r = await fetch(base + '/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: wf, client_id: 'qqbot-refine' }), signal: AbortSignal.timeout(30000) })
    if (!r.ok) return { ok: false, error: '提交失败 HTTP ' + r.status }
    const j = await r.json()
    promptId = j.prompt_id || ''
  } catch (e) { return { ok: false, error: '提交失败：' + String(e?.message ?? e).slice(0, 100) } }
  if (!promptId) return { ok: false, error: '没有拿到 prompt_id' }
  const deadline = Date.now() + Math.max(30000, Number(d.timeoutMs ?? 240000))
  let imgs = []
  while (Date.now() < deadline && !imgs.length) {
    await new Promise((r) => setTimeout(r, 1200))
    try {
      const h = await (await fetch(base + '/history/' + promptId, { signal: AbortSignal.timeout(10000) })).json()
      const rec = h?.[promptId]
      if (!rec) continue
      const st = rec.status?.status_str
      if (st === 'error') return { ok: false, error: '执行失败（看 ComfyUI 日志）' }
      const outs = rec.outputs || {}
      // 优先 SaveImage（最终图），其次任何带图的节点；绝不优先用 Preview 的草图
      const saveKeys = Object.keys(outs).filter((k) => /Save/i.test(wf?.[k]?.class_type || ''))
      const anyKeys = Object.keys(outs).filter((k) => outs[k]?.images?.length)
      const pick = saveKeys.find((k) => outs[k]?.images?.length) || anyKeys[anyKeys.length - 1]
      if (pick && outs[pick]?.images?.length) imgs = outs[pick].images.slice(0, 4)
    } catch { /* 继续轮询 */ }
  }
  if (!imgs.length) return { ok: false, error: '生成超时' }
  try {
    // 子目录：群/私聊各自一个，避免所有图堆在一个文件夹里
  const subDir = String(opts?.outSubdir || '').trim().replace(/[\\\\/:*?"<>|]/g, '')
  const outRoot = String(d.outDir || '').trim() || dirs.generated || dirs.tmp
  const outDir = subDir ? join(outRoot, subDir) : outRoot
    mkdirSync(outDir, { recursive: true })
    const saved = []
    let buf = null
    let lastErr = ''
    for (let i = 0; i < imgs.length; i++) {
      const im = imgs[i]
      const q = '/view?filename=' + encodeURIComponent(im.filename) + '&subfolder=' + encodeURIComponent(im.subfolder || '') + '&type=' + encodeURIComponent(im.type || 'output')
      const rr = await fetch(base + q, { signal: AbortSignal.timeout(60000) })
      if (!rr.ok) { lastErr = '下载图片失败 HTTP ' + rr.status; continue }
      const b = Buffer.from(await rr.arrayBuffer())
      const pp = join(outDir, 'draw-' + Date.now() + '-' + i + '.png')
      writeFileSync(pp, b)
      saved.push(pp)
      if (!buf) buf = b
    }
    if (!saved.length) return { ok: false, error: lastErr || '下载图片失败' }
    const p = saved[0]
    // 出图后按需自动放大一档（原生上限 2048，要 2560 只能超分）
    let finalPath = p
    const upTo = Number(d.autoUpscaleTo || 0) || Number(canvas.upscaleTo || 0)
    if (upTo > Math.max(width, height)) {
      try {
        const u = await upscaleImage(cfg, p, { longEdge: Math.min(8192, upTo) })
        if (u?.ok && u.path) finalPath = u.path
      } catch { /* 放大失败就用原图，不耽误这次出图 */ }
    }
    audit('draw.ok', { bytes: buf.length, w: width, h: height, ref: !!uploaded, style: style?.name || '', arch: wfArch, baseModel: bm?.name || '', wf: wfFile, applied, prompt: String(userText ?? '').slice(0, 60) })
    if (d.freeAfter !== false) { try { void freeComfy(cfg) } catch { /* ignore */ } }
    return {
      ok: true, path: finalPath, paths: saved, bytes: buf.length, seed: seedUsed,
      applied,
      autoBody,
      canvas: { width: photoFinal ? photoFinal.width : width, height: photoFinal ? photoFinal.height : height, why: canvas.why || '' },
      translated: translated ? true : false,
      dropped: budget.dropped,
      promptTokens: budget.est,
      promptLimit: budget.limit,
      // 被裁了就把裁掉的东西说出来，别让用户以为整条都生效了
      note: budget.trimmed
        ? '提示词约 ' + budget.est + ' token，超过这套底模的 ' + budget.limit + ' 上限，尾部裁掉 ' + budget.dropped.length + ' 段：' + budget.dropped.slice(0, 6).join('、') + (budget.dropped.length > 6 ? ' 等' : '')
        : '',
    }
  } catch (e) { return { ok: false, error: '下载失败：' + String(e?.message ?? e).slice(0, 100) } }
}

// ── 先搜一下再画 / 查事实：给用户看「我理解成什么」，不是把搜索结果塞进提示词 ──
function stripTags(s) {
  return String(s ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim()
}

/** DuckDuckGo 跳转链接里取真实地址 */
function realUrl(href) {
  const h = String(href ?? '')
  const m = h.match(/[?&]uddg=([^&"]+)/)
  if (!m) return h
  try { return decodeURIComponent(m[1]) } catch { return h }
}

/**
 * 解析 DuckDuckGo HTML 结果页：标题 + 链接 + 摘要。
 * 只取标题和摘要：抓正文会把这些不可信页面整段灌进上下文，风险大过收益。
 */
export function parseDdg(html, limit = 3) {
  const txt = String(html ?? '')
  const titles = [...txt.matchAll(/class="result__a"[^>]*>([\s\S]{0,400}?)<\/a>/g)]
  const snips = [...txt.matchAll(/class="result__snippet"[^>]*>([\s\S]{0,800}?)<\/a>/g)]
  const out = []
  for (let i = 0; i < titles.length && out.length < Math.max(1, limit); i++) {
    const title = stripTags(titles[i][1])
    if (!title) continue
    const href = (titles[i][0].match(/href="([^"]+)"/) ?? [])[1] ?? ''
    const sn = snips[i] ? stripTags(snips[i][1]) : ''
    out.push({ title: title.slice(0, 90), url: realUrl(href), snippet: sn.slice(0, 160) })
  }
  return out
}

/** 联网搜：返回 [{title,url,snippet}]，失败/空就返回空数组，绝不抛 */
export async function searchResults(query, limit = 4, { fetchImpl = fetch, timeoutMs = 12000 } = {}) {
  const q = String(query ?? '').trim()
  if (!q) return []
  try {
    const r = await fetchImpl('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q.slice(0, 80)), {
      headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(timeoutMs),
    })
    if (!r || !r.ok) return []
    const html = await r.text()
    return parseDdg(html, limit)
  } catch { return [] }
}

/** 老接口：只要摘要文本（画图那边用它给用户看理解结果） */
export async function searchSnippets(query, limit = 3) {
  const items = await searchResults(query, limit)
  return items.map((x) => x.snippet).filter((s) => s && s.length > 8).slice(0, limit)
}

// ── 先问后画：草稿 → 确认 → 生成 ──
const pending = new Map()
export function keyOf(peer, sender) { return String(peer) + ':' + String(sender) }
export function putPending(peer, sender, draft, ttlSec = 90) {
  const key = keyOf(peer, sender)
  pending.set(key, { ...draft, at: Date.now(), ttl: Math.max(20, Number(ttlSec) || 90) })
  if (pending.size > 200) { const k = pending.keys().next().value; pending.delete(k) }
  return pending.get(key)
}
export function getPending(peer, sender) {
  const key = keyOf(peer, sender)
  const p = pending.get(key)
  if (!p) return null
  if (Date.now() - p.at > p.ttl * 1000) { pending.delete(key); return null }
  return p
}
export function dropPending(peer, sender) { pending.delete(keyOf(peer, sender)) }

const YES = /^(画吧|画|开画|画起来|画呀|来吧|来|出图|搞|搞起|弄吧|整吧|开始|走起|那就画|可以画|好|好的|好啊|行|可以|嗯|嗯哼|确认|就这样|没问题|ok|okay|go|draw|yes)[!！。.~～]*$/i
export function parseConfirm(text) {
  const s = String(text ?? '').trim()
  if (!s) return { kind: 'none' }
  if (YES.test(s)) return { kind: 'yes' }
  const m = s.match(/^(改|换成|加|去掉|调整)[：:\s]*(.{1,150})$/s)
  if (m) return { kind: 'modify', text: m[2].trim() }
  return { kind: 'none' }
}

/** 生成一段「我准备这样画」的确认文案 */
export function draftMessage(draft, snippets) {
  // 不复述提示词：群友刚说过，再贴一遍就是复读
  const w = Number(draft.width) || 1536
  const h = Number(draft.height) || 2048
  // 按像素估时间：实测 1440×2560≈110 秒、768×1024≈32 秒
  const est = (n) => Math.max(20, Math.round(18 + (n * 25)))
  const sec = est((w * h) / 1e6)
  const secHi = Math.round(sec * 1.8)
  const small = est(0.79)
  const styleLine = draft.style && !draft.askStyle ? '· 风格：' + (draft.styleLabel || draft.style) : ''
  const lines = ['要画了哈。']
  lines.push(draft.ref ? '· 图生图（拿你发的图来画）· ' + w + '×' + h : '· ' + w + '×' + h + '（' + (draft.why || '自动画布') + '）')
  if (styleLine) lines.push(styleLine)
  if (draft.askStyle) lines.push('风格我按「' + (draft.styleLabel || draft.style || '默认') + '」来，想换说一声「改：电影级」这种就行。')
  if (!draft.ref && snippets && snippets.length) lines.push('参考：' + snippets[0].slice(0, 60))
  lines.push('')
  lines.push('「画」—— 直接出，约 ' + sec + ' 秒')
  lines.push('「细画」—— 多跑一遍精修，约 ' + secHi + ' 秒，细节更实')
  lines.push('「画2」「画3」—— 一次多来几张，最多三张，张张不一样')
  lines.push('')
  lines.push('尺寸能改：回「1K」快（约 ' + small + ' 秒），回「2K」大，写「壁纸」「半身」「特写」也行')
  lines.push('内容能改：「改：水彩」换风格 · 「加顶帽子」改描述 · 「换半身」改构图')
  lines.push(Math.round((draft.ttl || 90)) + ' 秒内都算数，过了就得重新说。')
  return lines.join('\n')
}
