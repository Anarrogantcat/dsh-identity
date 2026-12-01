/**
 * 命令卡片：把 #帮助 / #群状态 这类文本输出画成 PNG 图（0 token，不走模型）
 * 依赖 profile 里已有的 sharp（找不到就返回 null，由调用方回落纯文本）
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFileSync, readFileSync } from 'node:fs'
import { dirs } from './store.js'

let sharpMod = null
/** 依次尝试：插件自身、profile 的 node_modules、cwd；找不到返回 null（调用方回落文本） */
export async function getSharp() {
  if (sharpMod) return sharpMod
  const { existsSync, readdirSync } = await import('node:fs')
  const home = process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
  const cands = [new URL('../package.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')]
  // 真实 home 也试一把：测试 / 脚本把 DSH_HOME 指到临时目录时，sharp 通常只装在真实 profile 里
  const realHome = join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
  for (const h of [home, realHome]) {
    try {
      const prof = join(h, 'profiles')
      for (const p of readdirSync(prof)) cands.push(join(prof, p, 'node_modules', 'x.js'))
    } catch { /* ignore */ }
  }
  cands.push(join(process.cwd(), 'node_modules', 'x.js'))
  for (const base of cands) {
    try {
      const req = createRequire(base.startsWith('/') || /^[A-Za-z]:/.test(base) ? base : base)
      const p = req.resolve('sharp')
      const mod = await import(new URL(`file://${p.replace(/\\/g, '/')}`).href)
      sharpMod = mod.default ?? mod
      if (sharpMod) return sharpMod
    } catch { /* 下一个 */ }
  }
  try {
    const mod = await import('sharp')
    sharpMod = mod.default ?? mod
    return sharpMod
  } catch { return null }
}
const FONT = 'Microsoft YaHei, Segoe UI, sans-serif'
const BG_FILE = fileURLToPath(new URL('../assets/help-bg.jpg', import.meta.url))
// 背景：按卡片类型各挑一张（help / draw / styles），数据目录优先于插件自带
const bgCache = new Map()
const assetBg = (k) => fileURLToPath(new URL('../assets/' + k + '-bg.jpg', import.meta.url))
function bgFile(key = 'help') {
  if (bgCache.has(key)) return bgCache.get(key)
  const cands = [join(dirs.root, key + '-bg.jpg'), assetBg(key), join(dirs.root, 'help-bg.jpg'), BG_FILE]
  let pick = BG_FILE
  for (const c of cands) { try { readFileSync(String(c)); pick = c; break } catch { /* 下一个 */ } }
  bgCache.set(key, pick)
  return pick
}
export function resetBgCache() { bgCache.clear(); hasBgByKey = new Map(); return bgFile('help') }
let hasBgCache = null
let hasBgByKey = new Map()
function hasBg(key = 'help') {
  if (hasBgByKey.has(key)) return hasBgByKey.get(key)
  let ok = false
  try { readFileSync(String(bgFile(key))); ok = true } catch { ok = false }
  hasBgByKey.set(key, ok)
  return ok
}
const W = 860

function charW(ch) { return ch.charCodeAt(0) > 255 ? 1 : 0.55 }
/** 按像素宽度折行：maxPx 是这一列能放多宽（15px 字号下大约 30 个汉字） */
function wrapText(text, maxUnits) {
  const src = String(text ?? '')
  const out = []
  let cur = ''
  let w = 0
  for (const ch of src) {
    const cw = charW(ch)
    if (w + cw > maxUnits && cur) { out.push(cur); cur = ''; w = 0 }
    cur += ch
    w += cw
  }
  if (cur) out.push(cur)
  // 合并标点：末行只剩一两个标点时，贴回上一行，别单独占一行
  const punct = /^[）)」』。，、·！？：；]+$/
  while (out.length >= 2 && out[out.length - 1].length <= 2 && punct.test(out[out.length - 1])) {
    out[out.length - 2] += out.pop()
  }
  return out.length ? out : ['']
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * @param {{title:string, subtitle?:string, sections:{icon?:string,title:string,rows:{cmd:string,note?:string}[]}[], footer?:string}} data
 */
export function buildSvg(data) {
  const pad = 34
  const rowGap = 28
  let y = pad + 44
  const parts = []

  parts.push(`<text x="${pad}" y="${y}" font-family="${FONT}" font-size="27" font-weight="600" fill="#e6ecf7">${esc(data.title)}</text>`)
  if (data.subtitle) {
    y += 28
    parts.push(`<text x="${pad}" y="${y}" font-family="${FONT}" font-size="15" fill="#93a1bb">${esc(data.subtitle)}</text>`)
  }
  y += 34

  for (const s of data.sections) {
    parts.push(`<text x="${pad}" y="${y}" font-family="${FONT}" font-size="17" font-weight="600" fill="#cfe0ff">${esc((s.icon ? s.icon + ' ' : '') + s.title)}</text>`)
    y += 12
    parts.push(`<line x1="${pad}" y1="${y}" x2="${W - pad}" y2="${y}" stroke="#26314a" stroke-width="1"/>`)
    y += 22
    for (const r of s.rows) {
      parts.push(`<text x="${pad + 2}" y="${y}" font-family="${FONT}" font-size="16" fill="#8fb4ff">${esc(r.cmd)}</text>`)
      if (r.note) {
        const lines = wrapText(r.note, 30)
        lines.forEach((ln, i) => parts.push(`<text x="${pad + 320}" y="${y + i * 19}" font-family="${FONT}" font-size="15" fill="#93a1bb">${esc(ln)}</text>`))
        y += rowGap + (lines.length - 1) * 19
      } else {
        y += rowGap
      }
    }
    y += 14
  }

  let footer = ''
  if (data.footer) {
    y += 6
    parts.push(`<line x1="${pad}" y1="${y - 20}" x2="${W - pad}" y2="${y - 20}" stroke="#26314a" stroke-width="1"/>`)
    parts.push(`<text x="${pad}" y="${y}" font-family="${FONT}" font-size="14" fill="#37c98b">${esc(data.footer)}</text>`)
    y += 6
  }

  const h = Math.round(y + pad - 6)
  const bgKey = String(data.bg || 'help')
  var bgTag = ""
  if (hasBg(bgKey)) {
    try {
      var b64 = readFileSync(String(bgFile(bgKey))).toString("base64")
      bgTag = "<image href=" + "\"" + "data:image/jpeg;base64," + b64 + "\"" +
        " x=" + "\"" + "0" + "\"" + " y=" + "\"" + "0" + "\"" +
        " width=" + "\"" + W + "\"" + " height=" + "\"" + h + "\"" +
        " preserveAspectRatio=" + "\"" + "xMidYMid slice" + "\"" + "/>"
    } catch (e) { bgTag = "" }
  }
  const dimVal = data.dim != null ? Number(data.dim) : 0.62
  const dim = hasBg(bgKey) ? ' fill-opacity="' + dimVal + '"' : ""
  const head = `<rect x="0" y="0" width="${W}" height="${h}" rx="18" fill="#0d1420"${dim}/><rect x="0" y="0" width="${W}" height="5" rx="2" fill="${data.accent || '#4d8dff'}"/>`
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + h + '">' + bgTag + head + parts.join('') + '</svg>'
}
export async function renderPng(data) {
  const sharp = await getSharp()
  if (!sharp) return null
  try {
    const svg = buildSvg(data)
    const svgBuf = Buffer.from(svg)
    const bgKey = String(data.bg || 'help')
    if (!hasBg(bgKey)) return await sharp(svgBuf).png({ compressionLevel: 9 }).toBuffer()
    const meta = await sharp(svgBuf).metadata()
    const bg = await sharp(String(bgFile(bgKey))).resize(meta.width, meta.height, { fit: 'cover', position: 'centre' }).toBuffer()
    const buf = await sharp(bg).composite([{ input: svgBuf }]).png({ compressionLevel: 9 }).toBuffer()
    return buf
  } catch (e) {
    try { console.error('[card] 渲染失败：' + (e && e.message ? e.message : e)) } catch { /* ignore */ }
    return null
  }
}

/** 画一张图并落盘，返回本地路径（失败返回 null） */
export async function renderToFile(data, name = 'card') {
  const buf = await renderPng(data)
  if (!buf) return null
  try {
    const p = join(dirs.tmp, `${name}-${Date.now()}.png`)
    writeFileSync(p, buf)
    return p
  } catch {
    return null
  }
}


/** 画图专属帮助卡 */
export function drawHelpData() {
  return {
    bg: 'draw',
    dim: 0.86,
    accent: '#ff8a5c',
    title: '🐟 怎么让我画图',
    subtitle: '本地 ComfyUI 跑，不花 token；坏了就是本地服务没起来',
    sections: [
      {
        icon: '①',
        title: '怎么开口',
        rows: [
          { cmd: '画个 XX', note: '最自然，直接说就行' },
          { cmd: '#画 <描述>', note: '命令式，一样能用' },
          { cmd: '带图 + 描述', note: '图生图，保留原图构图和配色' },
          { cmd: '提到「大肥鱼/你自己」', note: '自动套角色设定（蓝发鲸尾那套）' },
        ],
      },
      {
        icon: '②',
        title: '画之前会问一句',
        rows: [
          { cmd: '画吧', note: '确认，开画' },
          { cmd: '改：水彩', note: '换风格（认风格名，不塞进描述）' },
          { cmd: '改：加顶帽子', note: '改描述' },
          { cmd: '不回', note: '90 秒内不说话就不画了，不催' },
        ],
      },
      {
        icon: '③',
        title: '风格怎么定',
        rows: [
          { cmd: '#风格', note: '看有哪些风格（这张卡旁边那张）' },
          { cmd: '#风格 像素', note: '把像素设成默认，之后都按它画' },
          { cmd: '画个像素风的我', note: '句子里带风格词，只这一张临时切' },
          { cmd: '#组合 体态', note: '叠身材/细节（只有 Krea2 系生效）' },
        ],
      },
      {
        icon: '④',
        title: '想画得更准',
        rows: [
          { cmd: '#种子 12345', note: '固定这组噪声，同描述出同一张；#种子 随机 放开' },
          { cmd: '#张数 2', note: '一次画 1-4 张，中途失败不吞前面的图' },
          { cmd: '#去噪 0.7', note: '图生图改多少：0.3 像原图，0.85 改动大' },
          { cmd: '#负面 加 多余的手指', note: '追加负面词；#负面 清空 撤掉' },
          { cmd: '#画历史', note: '最近 9 张；#画历史 2 重发第 2 张' },
          { cmd: '#lora 4', note: '按编号叠 LoRA；#lora 4 0.55 带强度，#lora 清空 回底模' },
          { cmd: '#底模 2', note: '换底模，工作流按架构自动换；#底模 默认 回风格自带' },
        ],
      },
      {
        icon: '⑤',
        title: '出问题看这里',
        rows: [
          { cmd: '#画状态', note: '生图开关、今天还剩几张' },
          { cmd: '本地服务没开', note: '会直说「ComfyUI 没起来」，不假装在画' },
          { cmd: 'NSFW', note: '要主人在面板里开，默认关' },
        ],
      },
    ],
    footer: '画图只认描述 + 风格 + 组合三样，说得越具体越好',
  }
}

/** 读 LoRA 说明表（插件自带，一个都没写的话返回空数组） */
export function loadLoraNotes() {
  try {
    const p = fileURLToPath(new URL('../assets/comfyui/lora-notes.json', import.meta.url))
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch { return [] }
}

/** LoRA 帮助卡：有什么、管什么、怎么指定 */
export function loraCardData(notes = loadLoraNotes()) {
  const groups = []
  const order = []
  notes.forEach((n, i) => {
    const g = n.group || '其它'
    if (!order.includes(g)) { order.push(g); groups.push({ title: g, rows: [] }) }
    groups[order.indexOf(g)].rows.push({
      cmd: (i + 1) + ' · ' + n.label,
      note: n.desc + (n.name === '__nsfw__' ? '' : '（' + n.name.replace(/\.safetensors$/, '') + '）'),
    })
  })
  return {
    bg: 'styles',
    dim: 0.86,
    accent: '#b07dff',
    title: '🐟 有哪些 LoRA，怎么指定',
    subtitle: 'LoRA 就是往底模上叠的小补丁：#lora 看清单，#lora <序号> [强度] 叠一个',
    sections: [
      {
        title: '怎么用',
        rows: [
          { cmd: '#lora', note: '看这张卡（所有能叠的）' },
          { cmd: '#lora 4', note: '叠第 4 个，强度默认 0.7' },
          { cmd: '#lora 4 0.55', note: '叠第 4 个，强度 0.55（越接近 1 越像那个 LoRA）' },
          { cmd: '#lora 清空', note: '撤掉叠的 LoRA，回到底模' },
          { cmd: '#组合 柔光', note: '预设组合（LoRA 打包好的，一次叠好几个）' },
        ],
      },
      ...groups,
    ],
    footer: '只有 Krea2 系能叠 LoRA；SD1.5 那几条不认，会跳过',
  }
}

/** 风格一览卡：按基础模型分组，标出能不能叠组合 */
export function stylesCardData(styles, defaultName) {
  const groups = [
    ['Krea2（能叠组合，慢一点但最好看）', styles.filter((s) => s.kind === 'Krea2')],
    ['Z-Image（快，21 秒左右）', styles.filter((s) => s.kind === 'Z-Image')],
    ['SD1.5（最老最稳，5 秒）', styles.filter((s) => s.kind === 'SD1.5')],
  ]
  return {
    bg: 'styles',
    dim: 0.84,
    accent: '#37c98b',
    title: '🐟 现有的风格',
    subtitle: '发「#风格 <名字>」设成默认；句子里带风格词只切这一张',
    sections: groups
      .filter(([, list]) => list.length)
      .map(([title, list]) => ({
        title,
        rows: list.map((s) => {
          const speed = s.kind === 'Krea2' ? '约 25 秒' : s.kind === 'Z-Image' ? '约 21 秒' : '约 6 秒'
          const combo = s.kind === 'Krea2' ? '能叠组合' : '不叠组合'
          const tail = speed + ' · ' + combo + (s.isDefault ? ' · 当前默认' : '')
          return {
            cmd: (s.isDefault ? '★ ' : '') + s.label,
            note: (s.desc || s.name) + '（' + tail + '）',
          }
        }),
      })),
    footer: '★ 是当前默认；共 ' + styles.length + ' 个风格',
  }
}
export function helpCardData() {
  return {
    title: '🐟 大肥鱼 · 命令卡',
    subtitle: '全部命令都在模型之前处理：不消耗 token，也不写入聊天上下文',
    sections: [
      {
        icon: '🖼️',
        title: '生图（本地 ComfyUI，不花 token）',
        rows: [
          { cmd: '#画 <描述>', note: '画一张；提到「大肥鱼/鲸鱼娘」会自动套角色设定' },
          { cmd: '#画帮助', note: '生图专用卡：确认流程、参数、底模、LoRA 都在这张上' },
          { cmd: '#风格', note: '看现有风格 / 设默认；或说「用像素风画…」' },
          { cmd: '#底模', note: '看装了哪些底模 / 换一个；清单自动缓存，装新模型发「#底模 刷新」' },
          { cmd: '#画 用像素风画…', note: '句子里带风格词就临时切，不用改默认' },
          { cmd: '#画状态', note: '生图开关 + 本群/你今天还剩几张' },
        ],
      },
      {
        icon: '🪪',
        title: '认领与状态',
        rows: [
          { cmd: '#绑定 <8 位码>', note: '面板生成，一次性；绑定 Owner/本群/私聊' },
          { cmd: '#绑定本群', note: '群主/管理员可直接把本群加入白名单' },
          { cmd: '#群状态', note: '闭麦剩余、免打扰、群管识别情况' },
          { cmd: '#群列表 · #群成员', note: '看她在的群 / 本群成员与群名片（仅 onebot）' },
        ],
      },
      {
        icon: '🔇',
        title: '群秩序（Owner / Admin）',
        rows: [
          { cmd: '#闭嘴 30m', note: '让我完全闭嘴（Owner 仍可 @ 我）' },
          { cmd: '#余额 / #饭', note: '今天还剩多少饭' },
          { cmd: '#充值 5', note: '添饭钱（单次/每人/每日有上限）' },
          { cmd: '#饭账 / #充值码', note: '谁添过饭 / 要收款码' },
          { cmd: '#说话', note: '解除闭麦' },
          { cmd: '#撤回 <msgId>', note: '撤回消息（需我在群里是管理员）' },
          { cmd: '#禁言 <openid> 10m', note: '只能禁普通成员' },
          { cmd: '#解禁 <openid>', note: '解除禁言' },
          { cmd: '#踢人 <QQ> [不再同意]', note: '踢人（仅 onebot，需管理员）' },
          { cmd: '#名片 <QQ> 新名片', note: '改群名片（仅 onebot）' },
        ],
      },
      {
        icon: '🆘',
        title: '救援（Owner）',
        rows: [
          { cmd: '#内存', note: '看空闲内存 + vmmemWSL + 前 6 个吃内存的进程' },
          { cmd: '#清理', note: '按名单杀进程（默认 discord/steam/百度网盘/SillyTavern）' },
          { cmd: '#杀进程 <名字>', note: '精确杀一个（保命进程会被拒绝）' },
          { cmd: '#重启WSL', note: '立刻释放 WSL 占的内存（语音服务会停）' },
          { cmd: '#重启电脑 确认', note: '10 秒后重启；#取消重启 可撤销' },
        ],
      },
      {
        icon: '🧠',
        title: '记忆与人设',
        rows: [
          { cmd: '#记得 内容', note: '写入长期记忆（会淡忘，被提及会加强）' },
          { cmd: '#忘掉 关键词', note: '删除匹配的记忆' },
          { cmd: '#记忆', note: '看最近的记忆条目' },
          { cmd: '#人设 列表 / #人设 切换 <名字>', note: '切换人设（面板里可建库）' },
        ],
      },
      {
        icon: '🎨',
        title: '表情包',
        rows: [
          { cmd: '#表情 无语', note: '从图库挑一张发（情绪：开心/无语/生气…）' },
          { cmd: '#同步图库', note: '同步远程图库索引' },
        ],
      },
      {
        icon: '📺',
        title: 'B站',
        rows: [
          { cmd: '#B站 <链接>', note: '解析视频信息与可选画质' },
          { cmd: '#B站订阅 <mid>', note: '订阅 UP 动态推送' },
          { cmd: '#B站订阅列表', note: '看当前订阅' },
          { cmd: '#B站推送 开/关', note: '仅 Owner' },
        ],
      },
      {
        icon: 'ℹ️',
        title: '其它',
        rows: [
          { cmd: '#帮助', note: '这张卡' },
          { cmd: '#赞', note: '给这条消息贴个表情（仅 onebot）' },
          { cmd: '#换头像 <图片地址>', note: '换她自己的头像（引用一张图再发也行；仅 Owner）' },
          { cmd: '#用量', note: '闸门计数与钩子状态' },
        ],
      },
    ],
    footer: '管理类命令仅 Owner / Admin 可用 · 斜杠命令（/model 等）仅 Owner · 全部 0 token',
  }
}

