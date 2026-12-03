/**
 * 本地放大：ComfyUI 跑 4x 模型，再按目标长边缩回去（默认 2K）。
 *
 * 为什么不直接 4x 出图：768×1024 的图 4x 是 3072×4096，十几 MB，
 * 群里发图会被压回 1080p 左右，等于白放；缩到 2048 长边 + 发文件才看得见细节。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirs, audit } from './store.js'

export const DEFAULT_UPSCALER = '4xNomos8k_atd_jpg.safetensors'
export const DEFAULT_LONG_EDGE = 2048

function comfyBase(cfg) {
  return String(cfg?.draw?.serviceUrl || 'http://127.0.0.1:8188').replace(/\/$/, '')
}

/** 目标长边解析：#放大 2k / 4k / 数字；默认 2048 */
export function parseLongEdge(arg, fallback = DEFAULT_LONG_EDGE) {
  const s = String(arg ?? '').trim().toLowerCase()
  if (!s) return fallback
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(k|p)?$/)
  if (!m) return fallback
  const v = Number(m[1])
  if (!Number.isFinite(v) || v <= 0) return fallback
  const px = m[2] === 'k' ? Math.round(v * 1024) : Math.round(v)
  return Math.max(512, Math.min(8192, px))
}

/** 长边缩放到目标，保持比例（纯函数，方便测） */
export function fitLongEdge(w, h, longEdge) {
  const W = Number(w) || 0
  const H = Number(h) || 0
  if (!W || !H || !longEdge) return { width: W, height: H, scaled: false }
  const cur = Math.max(W, H)
  if (cur <= longEdge) return { width: W, height: H, scaled: false }
  const k = longEdge / cur
  return { width: Math.max(1, Math.round(W * k)), height: Math.max(1, Math.round(H * k)), scaled: true }
}

async function getSharp() {
  try {
    const { createRequire } = await import('node:module')
    const req = createRequire(fileURLToPath(new URL('../package.json', import.meta.url)))
    // 候选路径不写死用户名：跟着 DSH_HOME / 用户目录走
    const { homedir } = await import('node:os')
    const { join } = await import('node:path')
    const home = process.env.DSH_HOME || join(homedir(), '.dsh')
    const cands = [
      'sharp',
      join(home, 'profiles', 'desktop', 'node_modules', 'sharp'),
      join(home, 'profiles', 'web', 'node_modules', 'sharp'),
    ]
    for (const p of cands) {
      try { return req(p) } catch { /* next */ }
    }
  } catch { /* ignore */ }
  return null
}

async function postImage(base, buf, name) {
  const form = new FormData()
  form.append('image', new Blob([buf], { type: 'image/png' }), name)
  form.append('overwrite', 'true')
  const r = await fetch(base + '/upload/image', { method: 'POST', body: form, signal: AbortSignal.timeout(60000) })
  if (!r.ok) throw new Error('上传失败 ' + r.status)
  const j = await r.json()
  return j?.name ? (j.subfolder ? j.subfolder + '/' + j.name : j.name) : null
}

/**
 * 放大一张本地图。
 * 返回 { ok, path, width, height, bytes, model, scaled, error? }
 */
export async function upscaleImage(cfg, inputPath, { longEdge = DEFAULT_LONG_EDGE } = {}) {
  const base = comfyBase(cfg)
  const model = String(cfg?.draw?.upscaleModel || DEFAULT_UPSCALER)
  let buf
  try { buf = readFileSync(String(inputPath)) } catch (e) { return { ok: false, error: '读不到原图：' + String(e?.message ?? e).slice(0, 80) } }

  let uploaded
  try { uploaded = await postImage(base, buf, 'up-' + Date.now() + '.png') } catch (e) { return { ok: false, error: 'ComfyUI 收图失败：' + String(e?.message ?? e).slice(0, 80) } }
  if (!uploaded) return { ok: false, error: 'ComfyUI 没给文件名' }

  const wf = {
    '1': { class_type: 'LoadImage', inputs: { image: uploaded, upload: 'image' } },
    '2': { class_type: 'UpscaleModelLoader', inputs: { model_name: model } },
    '3': { class_type: 'ImageUpscaleWithModel', inputs: { upscale_model: ['2', 0], image: ['1', 0] } },
    '4': { class_type: 'SaveImage', inputs: { filename_prefix: 'upscale', images: ['3', 0] } },
  }
  let promptId
  try {
    const r = await fetch(base + '/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: wf, client_id: 'upscale' }), signal: AbortSignal.timeout(30000) })
    const j = await r.json()
    if (!r.ok) return { ok: false, error: '提交被拒：' + JSON.stringify(j).slice(0, 200) }
    promptId = j.prompt_id
  } catch (e) { return { ok: false, error: '提交失败：' + String(e?.message ?? e).slice(0, 80) } }

  let imgBuf = null
  const deadline = Date.now() + 180000
  while (Date.now() < deadline) {
    await new Promise((x) => setTimeout(x, 1500))
    try {
      const h = await (await fetch(base + '/history/' + promptId, { signal: AbortSignal.timeout(15000) })).json()
      const rec = h?.[promptId]
      if (!rec) continue
      if (rec.status?.status_str === 'error') {
        const e = (rec.status?.messages || []).filter((m) => m[0] === 'execution_error').map((m) => m[1])
        return { ok: false, error: '放大失败：' + JSON.stringify(e).slice(0, 200) }
      }
      for (const k of Object.keys(rec.outputs || {})) {
        const im = rec.outputs[k]?.images?.[0]
        if (!im) continue
        const v = await fetch(base + '/view?filename=' + encodeURIComponent(im.filename) + '&subfolder=' + encodeURIComponent(im.subfolder || '') + '&type=' + encodeURIComponent(im.type || 'output'), { signal: AbortSignal.timeout(60000) })
        imgBuf = Buffer.from(await v.arrayBuffer())
        break
      }
    } catch { /* 继续等 */ }
    if (imgBuf) break
  }
  if (!imgBuf) return { ok: false, error: '放大超时' }

  // 缩到目标长边（4x 出图太大，群里发文件也别塞 40MB）
  const sharp = await getSharp()
  let out = imgBuf
  let scaled = false
  let meta = { width: 0, height: 0 }
  if (sharp) {
    try {
      const m = await sharp(imgBuf).metadata()
      const fit = fitLongEdge(m.width, m.height, longEdge)
      meta = { width: fit.width, height: fit.height }
      if (fit.scaled) {
        out = await sharp(imgBuf).resize(fit.width, fit.height, { fit: 'fill' }).png({ compressionLevel: 9 }).toBuffer()
        scaled = true
      }
    } catch { /* sharp 失败就用原尺寸 */ }
  }

  const dir = join(dirs.generated)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'upscale-' + Date.now() + '.png')
  try { writeFileSync(path, out) } catch (e) { return { ok: false, error: '存盘失败：' + String(e?.message ?? e).slice(0, 80) } }
  try { audit('draw.upscale', { model, w: meta.width, h: meta.height, bytes: out.length, scaled }) } catch { /* ignore */ }
  return { ok: true, path, width: meta.width, height: meta.height, bytes: out.length, model, scaled }
}
