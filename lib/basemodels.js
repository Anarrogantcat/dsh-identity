/**
 * 底模册：一个模型文件属于哪套架构、配哪条工作流、默认采样参数。
 *
 * 为什么非要有这一层：底模和架构是绑死的。SD1.5 走 CheckpointLoaderSimple，
 * Z-Image / Krea2 走 UNETLoader + 各自的 VAE/CLIP；换底模不换工作流 =
 * 直接把对方的模型名塞进别人的图里，ComfyUI 报 value_not_in_list 或 400。
 * 所以「切底模」这个动作必须同时决定工作流，这条规则只写在这里一处。
 */
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const DEFAULT_COMFY = 'http://127.0.0.1:8188'

/** 三套架构：文生图/图生图各一条工作流 + 该架构的默认采样参数 */
export const ARCHS = {
  sd15: {
    key: 'sd15',
    label: 'SD1.5',
    txt: 'sd15_txt2img.json',
    img: 'sd15_img2img.json',
    defaults: { steps: 22, cfg: 7, sampler: 'dpmpp_2m', scheduler: 'karras', width: 512, height: 768 },
    note: '经典 SD1.5，LoRA 走 LoraLoader（同时改 model/clip）',
  },
  zimage: {
    key: 'zimage',
    label: 'Z-Image',
    txt: 'zimage_txt2img.json',
    img: 'zimage_img2img.json',
    defaults: { steps: 8, cfg: 1, sampler: 'res_multistep', scheduler: 'simple', width: 832, height: 1024 },
    note: 'NextDiT 架构，turbo 底模 8 步就够',
  },
  krea2: {
    key: 'krea2',
    label: 'Krea2',
    txt: 'krea2_txt2img.json',
    img: 'krea2_img2img.json',
    defaults: { steps: 8, cfg: 1, sampler: 'er_sde', scheduler: 'simple', width: 768, height: 1024 },
    note: 'Krea2 turbo，19 条 LoRA 和「组合」只认这套',
  },
}

/** 工作流文件名 → 架构 */
export function archOfWorkflow(file) {
  const s = String(file || '')
  if (/krea2/i.test(s)) return 'krea2'
  if (/zimage/i.test(s)) return 'zimage'
  if (/sd15/i.test(s)) return 'sd15'
  return null
}

/** 画风没写工作流时的兜底架构（老配置全都是 SD1.5） */
export function styleArch(style) {
  return archOfWorkflow(style?.workflow) || 'sd15'
}

/** 按架构挑工作流；withRef = 图生图 */
export function pickWorkflow(arch, { withRef = false } = {}) {
  const a = ARCHS[arch] || ARCHS.sd15
  return withRef ? a.img : a.txt
}

export function archLabel(arch) {
  return ARCHS[arch]?.label || '未知架构'
}

/** 工作流文件是不是真的在（装机/打包漏文件时能当场发现，别等到出图才崩） */
export function workflowPresent(file) {
  try { return existsSync(fileURLToPath(new URL('../assets/comfyui/' + file, import.meta.url))) } catch { return false }
}

/** 视频/放大/换脸那类：名字在 unet 列表里，但不是画图底模 */
const NOT_DRAW_MODEL = /wan|i2v|t2v|minimax|seedvr|upscale|esrgan|controlnet|ipadapter/i

/**
 * 模型文件名 → 架构。认不出的返回 null（宁可拒绝，也不瞎塞）。
 * 只按名字认，不猜血统：认不出就是认不出。
 */
export function archOfModel(name) {
  const f = String(name || '').trim().toLowerCase()
  if (!f) return null
  if (!/\.(safetensors|ckpt|gguf)$/.test(f)) return null
  if (NOT_DRAW_MODEL.test(f)) return null
  if (/krea2|redcraft|red2craft/.test(f)) return 'krea2'
  if (/z[_-]?image/.test(f)) return 'zimage'
  if (/anything|sd[_-]?1[._]?5|sd15|anime.*v5/.test(f)) return 'sd15'
  return null
}

/** 验过的三副（跟着现有风格跑通过）；其余的能切但要标「未实测」 */
const VERIFIED = new Set([
  'anything-v5-PrtRE.safetensors',
  'z_image_turbo_bf16.safetensors',
  'krea2TurboOfficialComfy_krea2TurboFp8.safetensors',
])

const NOTES = {
  'anything-v5-PrtRE.safetensors': '动漫/水彩/像素/线稿那批风格在用',
  'z_image_turbo_bf16.safetensors': '写实那条在用',
  'krea2TurboOfficialComfy_krea2TurboFp8.safetensors': 'Krea2 官方 turbo，LoRA 只认它',
  'krea2_turbo_fp8_scaled.safetensors': 'Krea2 turbo 的另一份 fp8 缩放版',
  'krea2_turbo_int8_convrot.safetensors': 'Krea2 turbo 的 int8 量化版，显存更省',
  'red2craft23INT8INT4FP8_30Krea2.safetensors': 'Krea2 底的社区模型（Red2Craft）',
  'redcraftHybridH3A2A_30Krea2.safetensors': 'Krea2 底的社区模型（RedCraft Hybrid）',
}

/** 给命令/卡片用：一个模型的可读描述 */
export function describeModel(name) {
  const arch = archOfModel(name)
  return {
    name: String(name),
    arch,
    archLabel: arch ? archLabel(arch) : '',
    verified: VERIFIED.has(String(name)),
    note: NOTES[String(name)] || '',
    switchable: !!arch,
  }
}

/** 配置里固定的底模 → { name, arch, ... }；没设或认不出返回 null（回落到画风自带） */
export function resolveBaseModel(name) {
  const n = String(name || '').trim()
  if (!n) return null
  const arch = archOfModel(n)
  if (!arch) return null
  return { name: n, arch, ...ARCHS[arch] }
}

export function comfyBase(cfg) {
  const raw = String(cfg?.draw?.serviceUrl || DEFAULT_COMFY)
  return raw.replace(/\/$/, '')
}

/** /object_info 里实际装了什么（60 秒缓存，ComfyUI 没起就当空） */
let cache = { at: 0, base: '', list: null }
export async function installedBaseModels(cfg, { fresh = false } = {}) {
  const base = comfyBase(cfg)
  if (!fresh && cache.list && cache.base === base && Date.now() - cache.at < 60000) return cache.list
  const out = { ok: false, ckpt: [], unet: [] }
  try {
    const [c, u] = await Promise.all([
      fetch(base + '/object_info/CheckpointLoaderSimple', { signal: AbortSignal.timeout(6000) }).then((r) => r.json()),
      fetch(base + '/object_info/UNETLoader', { signal: AbortSignal.timeout(6000) }).then((r) => r.json()),
    ])
    const cks = c?.CheckpointLoaderSimple?.input?.required?.ckpt_name
    const uns = u?.UNETLoader?.input?.required?.unet_name
    out.ckpt = Array.isArray(cks?.[0]) ? cks[0].map(String) : []
    out.unet = Array.isArray(uns?.[0]) ? uns[0].map(String) : []
    out.ok = true
  } catch { /* ComfyUI 没起 → 空清单，命令那边会说明 */ }
  cache = { at: Date.now(), base, list: out }
  return out
}

/** 可切换清单（装了的 + 认得出架构的），验过的排前面；编号就是命令里的序号 */
export async function switchableModels(cfg, opts = {}) {
  const inst = await installedBaseModels(cfg, opts)
  const seen = new Set()
  const list = []
  for (const n of [...inst.ckpt, ...inst.unet]) {
    if (seen.has(n)) continue
    seen.add(n)
    const d = describeModel(n)
    if (d.switchable) list.push(d)
  }
  list.sort((a, b) => (Number(b.verified) - Number(a.verified)) || String(a.name).localeCompare(String(b.name)))
  return { ok: inst.ok, list }
}

/** 短名字：去掉扩展名，太长的截一段，够看清是哪个 */
export function shortModelName(name) {
  const s = String(name || '').replace(/\.(safetensors|ckpt|gguf)$/i, '')
  return s.length > 28 ? s.slice(0, 26) + '…' : s
}
