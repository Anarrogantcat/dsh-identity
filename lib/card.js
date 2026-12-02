/**
 * 命令卡片：把 #帮助 / #群状态 这类文本输出画成 PNG 图（0 token，不走模型）
 * 依赖 profile 里已有的 sharp（找不到就返回 null，由调用方回落纯文本）
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFileSync, readFileSync } from 'node:fs'
import { dirs } from './store.js'
import { shortModelName } from './basemodels.js'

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
          { cmd: '没说风格', note: '会先问用哪种（回风格名，或回「随便」用默认）' },
          { cmd: '画', note: '确认，单段出图，快' },
          { cmd: '细画', note: '确认，双段精修，慢一点但细节更实' },
          { cmd: '画2 / 画3', note: '一次出 2~3 张不同的（随机种子），最多三张' },
          { cmd: '1K / 2K', note: '1K 快（小图双段会自动放大精修），2K 大图' },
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
        title: '调参数（改了会一直生效）',
        rows: [
          { cmd: '#种子 12345', note: '固定这组噪声，同描述出同一张；#种子 随机 放开' },
          { cmd: '#张数 2', note: '一次画 1-4 张，中途失败不吞前面的图' },
          { cmd: '#去噪 0.7', note: '图生图改多少：0.3 像原图，0.85 改动大' },
          { cmd: '#负面 加 多余的手指', note: '追加负面词；#负面 清空 撤掉' },
        ],
      },
      {
        icon: '⑤',
        title: '看清单 / 看状态（只是看，不改东西）',
        rows: [
          { cmd: '#风格', note: '风格清单卡（17 条，带默认标记）' },
          { cmd: '#lora', note: 'LoRA 清单卡：' + loraCountText() + '，编号 + 说明，就是 #lora 4 里那个编号' },
          { cmd: '#底模', note: '装了哪些底模：编号 + 架构 + 验过没验过' },
          { cmd: '#底模卡', note: '底模清单卡：每个一条说明，编号就是 #底模 2 里那个' },
          { cmd: '#放大', note: '把刚画的那张放大到 2K（本地跑不发钱）；#放大 4k 更大' },
          { cmd: '#画历史', note: '最近 9 张；#画历史 2 重发第 2 张' },
          { cmd: '#画状态', note: '生图开关、ComfyUI 在不在、当前风格和底模、剩余额度' },
        ],
      },
      {
        icon: '⑥',
        title: '出问题看这里',
        rows: [
          { cmd: '单条指令看不懂', note: '发「#画帮助 种子」这种，单独出一张小卡' },
          { cmd: '提示词特别长', note: 'SD1.5 只吃 77 token，超了会自动裁尾巴，并告诉你裁掉了哪几段' },
          { cmd: '本地服务没开', note: '会直说「ComfyUI 没起来」，不假装在画' },
          { cmd: 'NSFW', note: '面板里的总开关；关着时命中敏感词或挂了 NSFW 组 LoRA 会直接拒' },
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

/** 清单条数：跟着 lora-notes.json 走，别写死数字 */
function loraCountText() {
  try {
    const n = loadLoraNotes().filter((x) => x.name !== '__nsfw__').length
    return n ? n + ' 条' : '清单'
  } catch { return '清单' }
}

/** LoRA 帮助卡：有什么、管什么、怎么指定 */
export function loraCardData(notes = loadLoraNotes()) {
  const groups = []
  const order = []
  notes.forEach((n, i) => {
    const g = n.group || '其它'
    if (!order.includes(g)) { order.push(g); groups.push({ title: g, rows: [] }) }
    const isMark = n.name === '__nsfw__'
    groups[order.indexOf(g)].rows.push({
      // 标记条不占编号，否则清单最后会蹦出个「47 · 还有 20 多个」
      cmd: (isMark ? '· ' : (i + 1) + ' · ') + n.label,
      note: n.desc + (isMark ? '' : '（' + n.name.replace(/\.safetensors$/, '') + '）'),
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
          { cmd: '#lora', note: '看有哪些 LoRA（' + loraCountText() + '带说明），编号就是 #lora 4 里那个' },
          { cmd: '#底模', note: '看装了哪些底模 / 换一个；清单自动缓存，装新模型发「#底模 刷新」' },
          { cmd: '#画帮助 <指令>', note: '单条指令的小卡，例如「#画帮助 种子」' },
          { cmd: '#画 用像素风画…', note: '句子里带风格词就临时切，不用改默认' },
          { cmd: '#画状态', note: '生图开关 + ComfyUI + 当前风格/底模 + 剩余额度' },
          { cmd: '#放大', note: '把上一张画放大到 2K，发文件不压缩' },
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


// ── 单条指令的小卡：`#画帮助 种子` / `#帮助 底模` ──
// 一条指令一张卡，只讲这一条：怎么发、发完会怎样、坑在哪。
const CMD_HELP = {
  画: {
    icon: '🖌️',
    title: '#画',
    desc: '让我画图，最常用的一条',
    rows: [
      { cmd: '#画 一只猫', note: '命令式，直接画' },
      { cmd: '画个猫', note: '不带 # 的日常说法，一样认' },
      { cmd: '带图 + 描述', note: '图生图：保留原图构图配色，按描述改' },
      { cmd: '带图 + 只写「画」', note: '拿这张图重画一遍（等同纠正）' },
    ],
    tips: [
      '提到「大肥鱼 / 鲸鱼娘 / 本鱼」会自动套角色设定，不用自己描述外观',
      '句子里带风格词（像素、水彩、电影感）只这一张临时切，不改默认',
      '描述里没说风格（写实/像素/水彩这种）会先问一句用哪种；说「随便」就用默认',
      '按 smart 模式，短而明确的描述直接画；含糊会先问一句「画吧」',
    ],
  },
  风格: {
    icon: '🎨',
    title: '#风格',
    desc: '底子长什么样：赛璐璐、写实、古风这些',
    rows: [
      { cmd: '#风格', note: '出风格清单卡（17 条，★ 是当前默认）' },
      { cmd: '#风格 像素', note: '设成默认，之后都按像素画' },
      { cmd: '#风格 默认', note: '回到内置默认（anime）' },
      { cmd: '#组合 体态', note: '另加身材/细节，只有 Krea2 系生效' },
    ],
    tips: [
      '没在句子里写风格时，画之前会先问你用哪种（除非面板设了默认）',
      '风格决定用哪套底模和工作流：SD1.5 / Z-Image / Krea2 三种',
      '统一叫「风格」，不叫别的名字',
    ],
  },
  底模: {
    icon: '🧱',
    title: '#底模',
    desc: '换底座模型；换风格其实就是在换底模',
    rows: [
      { cmd: '#底模', note: '看装了哪些：编号 + 架构 + 验过没验过' },
      { cmd: '#底模 2', note: '按编号换，工作流跟着架构自动换' },
      { cmd: '#底模 redcraft', note: '也可以报名字里的片段' },
      { cmd: '#底模 刷新', note: '装了新模型不想等缓存，强刷清单' },
      { cmd: '#底模 默认', note: '交回风格自带的底模' },
    ],
    tips: [
      '清单自动缓存 6 小时，启动时热一次；出图不会去查清单',
      '切到非 Krea2 架构时，LoRA 和组合不跟过去（会直接说）',
      '名字认不出架构的模型不给切，不瞎塞',
    ],
  },
  景别: {
    icon: '🎥',
    title: '#景别',
    desc: '控制画面里人物多大：全身 / 半身 / 特写',
    rows: [
      { cmd: '#景别 全身', note: '强度 -6，拉远出全身（实测 -5 是全身）' },
      { cmd: '#景别 特写', note: '强度 7，拉近做特写' },
      { cmd: '#景别 半身', note: '关掉滑块，回默认构图' },
      { cmd: '#景别 -3', note: '也能直接给数值，范围 -8 到 8' },
    ],
    tips: [
      '基于 zoom_krea2_loraholic 这个滑块 LoRA；它不吃总强度配额，所以数值可以很大',
      '只对 K2 系风格生效（它挂不上 SD1.5 / Z-Image）',
    ],
  },
  组合: {
    icon: '🧩',
    title: '#组合',
    desc: '一次叠好几个 LoRA（预设打包）',
    rows: [
      { cmd: '#组合 身体', note: '身材 0.6 + 胸滑块 0.5 + 臀 0.4 + 湿度 0.4（已实测）' },
      { cmd: '#组合 体态', note: '身材 0.7 + 胸 0.5 + 臀 0.4' },
      { cmd: '#组合 光照', note: '电影镜头 0.5 + 照片滑块 0.4（已实测）' },
      { cmd: '#组合 柔光', note: '写实照片 0.5 + 写实快照 0.4' },
      { cmd: '#组合 细节', note: '湿度 0.6 + 发长 0.6' },
      { cmd: '#组合 清空', note: '撤掉组合' },
    ],
    tips: ['同一个属性别叠两组（比如「身体」和「体态」都管胸臀），会互相抵消'],
  },
  放大: {
    icon: '🔍',
    title: '#放大',
    desc: '把刚画的图放大，默认 2K 长边，本地跑不花余额',
    rows: [
      { cmd: '#放大', note: '放大这个人最近画的一张 → 长边 2048' },
      { cmd: '#放大 4k', note: '长边 4096（文件会大，慎用）' },
      { cmd: '#放大 1024', note: '也能直接给像素数' },
    ],
    tips: [
      '用的是 4x 放大模型 + 本地缩回目标尺寸，不是简单拉伸',
      '2K 图会以文件发出来：QQ 的图片消息会压回 1080p，发图等于白放',
      '只认「最近一张画」；想放大别的图，先用图生图重画一次',
    ],
  },
  底模卡: {
    icon: '🧱',
    title: '#底模卡',
    desc: '每个底模一条说明，编号和切换命令对得上',
    rows: [
      { cmd: '#底模卡', note: '出清单卡：按架构分组，带说明、验过没验过、★ 当前固定的' },
      { cmd: '#底模 2', note: '看中哪个，按卡上的编号切' },
    ],
    tips: [
      '跟「#底模」的区别：那个是纯文字快查，这个带说明、适合慢慢挑',
      '清单有缓存，刚装了新模型先发「#底模 刷新」',
    ],
  },
  lora: {
    icon: '🧩',
    title: '#lora',
    desc: '叠风格补丁：身形、细节、质感微调',
    rows: [
      { cmd: '#lora', note: '出清单卡：' + loraCountText() + '，编号 + 说明 + 文件名' },
      { cmd: '#lora 4', note: '按编号叠上，默认强度 0.7' },
      { cmd: '#lora 4 0.55', note: '带强度，0.1-1.5，常用 0.5-0.8' },
      { cmd: '#lora 加 7 0.6', note: '在现有基础上再叠一条（最多 16 条，总强度 12 封顶，滑块类不占额度）' },
      { cmd: '#lora 清空', note: '撤掉，回到底模' },
    ],
    tips: [
      '只对 Krea2 系有效；在 SD1.5 / Z-Image 上叠会直说不行',
      '「#lora 4」是换掉；「#lora 加 4」是叠上去，能串 4 条（3 条实测过）',
      'NSFW 那几条在清单里，标了「要主人开」',
    ],
  },
  种子: {
    icon: '🎲',
    title: '#种子',
    desc: '固定随机数，同一描述出同一张',
    rows: [
      { cmd: '#种子', note: '看现在是固定还是随机' },
      { cmd: '#种子 12345', note: '固定成这个数，之后同描述出同一张' },
      { cmd: '#种子 随机', note: '放开，每张都不一样' },
    ],
    tips: ['调构图最有用：出到差不多的那张，锁种子再微调描述'],
  },
  张数: {
    icon: '🖼️',
    title: '#张数',
    desc: '一次出几张',
    rows: [
      { cmd: '#张数', note: '看现在一次几张' },
      { cmd: '#张数 2', note: '一次 1-4 张，多的更好挑' },
    ],
    tips: ['中途失败不会吞前面已经画好的，能出几张给几张'],
  },
  去噪: {
    icon: '🌫️',
    title: '#去噪',
    desc: '图生图改多少，只影响带图的',
    rows: [
      { cmd: '#去噪', note: '看当前强度' },
      { cmd: '#去噪 0.3', note: '很贴原图，只小改' },
      { cmd: '#去噪 0.85', note: '改动大，只留构图' },
    ],
    tips: ['范围 0.2-0.95；文生图不看这个'],
  },
  负面: {
    icon: '🚫',
    title: '#负面',
    desc: '加不想出现的东西',
    rows: [
      { cmd: '#负面', note: '看当前额外负面词' },
      { cmd: '#负面 加 多余的手指', note: '追加一条' },
      { cmd: '#负面 清空', note: '全部撤掉' },
    ],
    tips: ['追加在末尾，不会覆盖风格自带的负面词'],
  },
  画历史: {
    icon: '🗂️',
    title: '#画历史',
    desc: '最近画过什么',
    rows: [
      { cmd: '#画历史', note: '列出最近画的（最多 9 张，带描述和风格）' },
      { cmd: '#画历史 2', note: '重发第 2 张' },
    ],
    tips: ['每人分开记，存在内存里，宿主重启就清空'],
  },
  背景: {
    icon: '🖼️',
    title: '#背景',
    desc: '换帮助卡的底图（仅主人）',
    rows: [
      { cmd: '#背景', note: '带图发：把这张图设成帮助卡背景' },
      { cmd: '#背景 默认', note: '换回内置那张' },
    ],
    tips: ['只影响帮助卡，不影响画图'],
  },
  画状态: {
    icon: '📊',
    title: '#画状态',
    desc: '生图现在能不能用、还剩多少',
    rows: [
      { cmd: '#画状态', note: '一次看全：开关、ComfyUI、风格、底模、额度' },
    ],
    tips: ['说「ComfyUI 没起来」就是本地服务没开，不是本鱼偷懒'],
  },
}

/** 单条指令帮助卡；topic 不认识返回 null（调用方给清单） */
export function cmdHelpData(topic) {
  const key = String(topic ?? '').trim().replace(/^[#＃]/, '').replace(/^画帮助$/, '')
  const t = CMD_HELP[key] || null
  if (!t) return null
  return {
    bg: 'draw',
    dim: 0.86,
    accent: '#ff8a5c',
    title: '🐟 ' + t.title + ' 怎么用',
    subtitle: t.desc,
    sections: [
      {
        icon: t.icon || '•',
        title: '怎么发',
        rows: t.rows,
      },
      {
        icon: '💡',
        title: '要知道的',
        rows: (t.tips || []).map((x) => ({ cmd: '', note: x })),
      },
    ],
    footer: '发「#画帮助」看完整生图卡 · 发「#画帮助 <指令>」看单条',
  }
}

/** 底模清单卡：每个底模一条说明，编号和 `#底模 N` 对得上 */
export function baseModelCardData(list = [], current = '') {
  const idx = new Map(list.map((m, i) => [m.name, i + 1]))
  const sections = []
  for (const g of ['Krea2', 'Z-Image', 'SD1.5']) {
    const rows = list
      .filter((m) => m.archLabel === g)
      .map((m) => ({
        cmd: (idx.get(m.name) || '') + ' · ' + shortModelName(m.name) + (m.name === current ? ' ★' : ''),
        note: (m.note ? m.note + '；' : '本鱼还不认识这个名字；') + (m.verified ? '验过' : '未实测'),
      }))
    if (rows.length) sections.push({ title: g + '（' + rows.length + ' 个）', rows })
  }
  if (!sections.length) {
    sections.push({ title: '现在没有能切的底模', rows: [{ cmd: '', note: 'ComfyUI 没起，或者装着的模型本鱼一个都认不出来' }] })
  }
  return {
    bg: 'draw',
    dim: 0.86,
    accent: '#ff8a5c',
    title: '🐟 有哪些底模',
    subtitle: current
      ? '现在固定：' + shortModelName(current) + '（发「#底模 默认」交回风格）'
      : '现在跟着风格走；★ 是当前固定的那个',
    sections,
    footer: '发「#底模 2」按编号切 · 「#底模 刷新」重查 · 验过 = 真出过图（K2 还验过挂 LoRA）',
  }
}

/** 有单条小卡的指令名（给「不知道发哪个」时列出来） */
export function cmdHelpTopics() {
  return Object.keys(CMD_HELP)
}
