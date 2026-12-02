/**
 * 底模册：一个模型文件属于哪套架构、配哪条工作流、默认采样参数。
 *
 * 为什么非要有这一层：底模和架构是绑死的。SD1.5 走 CheckpointLoaderSimple，
 * Z-Image / Krea2 走 UNETLoader + 各自的 VAE/CLIP；换底模不换工作流 =
 * 直接把对方的模型名塞进别人的图里，ComfyUI 报 value_not_in_list 或 400。
 * 所以「切底模」这个动作必须同时决定工作流，这条规则只写在这里一处。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirs } from './store.js'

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
  if (/krea2|krea[-_ ]?turbo|vxp|krea|redcraft|red2craft|rimix|amateur[-_ ]?mix|redmix/.test(f)) return 'krea2'
  if (/z[_-]?image|zibzi/.test(f)) return 'zimage'
  if (/anything|sd[_-]?1[._]?5|sd15|anime.*v5/.test(f)) return 'sd15'
  return null
}

/** 验过的三副（跟着现有风格跑通过）；其余的能切但要标「未实测」 */
const VERIFIED = new Set([
  'anything-v5-PrtRE.safetensors',
  'z_image_turbo_bf16.safetensors',
  'krea2TurboOfficialComfy_krea2TurboFp8.safetensors',
  'lustify-v10-krea-turbo-fp8.safetensors',
  'krea2_turbo_fp8_scaled.safetensors',
  'krea2_turbo_int8_convrot.safetensors',
  'red2craft23INT8INT4FP8_30Krea2.safetensors',
  'redcraftHybridH3A2A_30Krea2.safetensors',
  'VXP_Krea2_B031_INT8.safetensors',
  'rimixkv2.safetensors',
  'moodyWildMixZIBZID_v40BASE40STEPSCFG4.safetensors',
])

const NOTES = {
  'anything-v5-PrtRE.safetensors': '动漫/水彩/像素/线稿那批风格在用',
  'z_image_turbo_bf16.safetensors': '写实那条在用',
  'krea2TurboOfficialComfy_krea2TurboFp8.safetensors': 'Krea2 官方 turbo，LoRA 只认它',
  'krea2_turbo_fp8_scaled.safetensors': 'Krea2 turbo 的另一份 fp8 缩放版（实测能出图、能吃 LoRA）',
  'krea2_turbo_int8_convrot.safetensors': 'Krea2 turbo 的 int8 量化版，显存更省（实测能吃 LoRA）',
  'red2craft23INT8INT4FP8_30Krea2.safetensors': 'Krea2 底的社区模型（Red2Craft，实测能吃 LoRA）',
  'VXP_Krea2_B031_INT8.safetensors': 'Krea2 底的社区模型（VXP B031 int8，实测出图 + 吃 LoRA）',
  'Moody-Amateur-Mix-V6_00001__clean-int8_convrot.safetensors': 'Krea2 底的社区模型（Moody Amateur Mix V6，实测出图 + 吃 LoRA）',
  'krea2_turbo_anime_fp8_e4m3.safetensors': 'Krea2 turbo 的动漫专精版（fp8，8 步 / CFG1；还没实测）',
  'rimixkv2.safetensors': 'Krea2 底的社区模型（Ri-mix v2，实测出图 + 吃 LoRA）',
  'moodyWildMixZIBZID_v40BASE40STEPSCFG4.safetensors': 'Z-Image 底的社区模型（moodyWildMix ZI，实测出图；Z 系没有专属 LoRA）',
  'redcraftHybridH3A2A_30Krea2.safetensors': 'Krea2 底的社区模型（RedCraft Hybrid，实测能吃 LoRA，但加载慢一点）',
  'lustify-v10-krea-turbo-fp8.safetensors': 'Krea2 底的社区模型（Lustify v10，实测出图正常）',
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

/** 清单缓存：6 小时算新鲜，过了才重查；装了新模型不想等就发「#底模 刷新」 */
export const CACHE_TTL_MS = 6 * 60 * 60 * 1000
/** 太旧的清单不拿来充数（14 天以外的不信） */
const STALE_LIMIT_MS = 14 * 24 * 60 * 60 * 1000

let cache = { at: 0, base: '', list: null }

function cacheFile() {
  try { return join(dirs.root, 'base-models.json') } catch { return '' }
}

function readDiskCache(base) {
  try {
    const p = cacheFile()
    if (!p || !existsSync(p)) return null
    const j = JSON.parse(readFileSync(p, 'utf8'))
    if (!j || j.base !== base || !Array.isArray(j.ckpt) || !Array.isArray(j.unet)) return null
    if (!Number.isFinite(Number(j.at))) return null
    return { at: Number(j.at), ckpt: j.ckpt.map(String), unet: j.unet.map(String) }
  } catch { return null }
}

function writeDiskCache(base, list) {
  try {
    const p = cacheFile()
    if (!p) return
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, JSON.stringify({ at: Date.now(), base, ckpt: list.ckpt, unet: list.unet }), 'utf8')
  } catch { /* 落不了盘也不影响这次用 */ }
}

/** 真的去问 ComfyUI：装了哪些 ckpt / unet */
async function probeBaseModels(cfg) {
  const base = comfyBase(cfg)
  try {
    const [c, u] = await Promise.all([
      fetch(base + '/object_info/CheckpointLoaderSimple', { signal: AbortSignal.timeout(6000) }).then((r) => r.json()),
      fetch(base + '/object_info/UNETLoader', { signal: AbortSignal.timeout(6000) }).then((r) => r.json()),
    ])
    const cks = c?.CheckpointLoaderSimple?.input?.required?.ckpt_name
    const uns = u?.UNETLoader?.input?.required?.unet_name
    return {
      ok: true,
      base,
      ckpt: Array.isArray(cks?.[0]) ? cks[0].map(String) : [],
      unet: Array.isArray(uns?.[0]) ? uns[0].map(String) : [],
    }
  } catch (e) {
    return { ok: false, base, ckpt: [], unet: [], error: String(e?.message ?? e).slice(0, 120) }
  }
}

/**
 * 装了什么底模。
 *   内存缓存 → 盘上缓存（6 小时内直接用，不碰网络）→ 现查（查完落盘）
 * 出图路径完全不调用这里，只有「#底模」这种要清单的地方会用。
 */
export async function installedBaseModels(cfg, { fresh = false, maxAgeMs = CACHE_TTL_MS } = {}) {
  const base = comfyBase(cfg)
  if (!fresh && cache.list && cache.base === base && Date.now() - cache.at < maxAgeMs) {
    return { ...cache.list, at: cache.at, cached: true, stale: false }
  }
  if (!fresh) {
    const disk = readDiskCache(base)
    if (disk && Date.now() - disk.at < maxAgeMs) {
      const list = { ok: true, base, ckpt: disk.ckpt, unet: disk.unet }
      cache = { at: disk.at, base, list }
      return { ...list, at: disk.at, cached: true, stale: false }
    }
  }
  const probed = await probeBaseModels(cfg)
  if (probed.ok) {
    cache = { at: Date.now(), base, list: probed }
    writeDiskCache(base, probed)
    return { ...probed, at: cache.at, cached: false, stale: false }
  }
  // 现查查不到（ComfyUI 没起）：有旧清单就先拿旧的顶着，标明有多旧
  const disk = readDiskCache(base)
  if (disk && Date.now() - disk.at < STALE_LIMIT_MS) {
    const list = { ok: true, base, ckpt: disk.ckpt, unet: disk.unet }
    cache = { at: disk.at, base, list }
    return { ...list, at: disk.at, cached: true, stale: true }
  }
  return { ok: false, base, ckpt: [], unet: [], at: 0, cached: false, stale: false, error: probed.error }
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
  return { ok: inst.ok, list, at: inst.at || 0, cached: !!inst.cached, stale: !!inst.stale, error: inst.error || '' }
}

/** 缓存多久以前查的，给人话 */
export function cacheAgeText(at) {
  if (!at) return '没查过'
  const mins = Math.max(0, Math.round((Date.now() - at) / 60000))
  if (mins < 1) return '刚查的'
  if (mins < 60) return mins + ' 分钟前查的'
  const hours = Math.round(mins / 60)
  if (hours < 48) return hours + ' 小时前查的'
  return Math.round(hours / 24) + ' 天前查的'
}

/** 短名字：去掉扩展名，太长的截一段，够看清是哪个 */
export function shortModelName(name) {
  const s = String(name || '').replace(/\.(safetensors|ckpt|gguf)$/i, '')
  return s.length > 28 ? s.slice(0, 26) + '…' : s
}
