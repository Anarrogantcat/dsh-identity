// 入站字段归一化：通道给的图片必须进 f.images，否则看图/图生图永远拿不到图
import { join } from 'node:path'
import { rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const HOME = process.env.TEMP.replace(/\\/g, '/') + '/dsh-test-parseimg'
try { rmSync(HOME, { recursive: true, force: true }) } catch {}
process.env.DSH_HOME = HOME
mkdirSync(HOME + '/profiles/desktop', { recursive: true })
writeFileSync(HOME + '/profiles/desktop/cordis.patch.yml', '- id: dsh-identity\n  config: {}\n', 'utf8')

const base = pathToFileURL(join(process.cwd(), 'lib')).href + '/'
const { ensureDirs } = await import(base + 'store.js')
ensureDirs()
const { parseRaw } = await import(base + 'channel-qq/gate.js')

const ok = []
const T = (n, c, e) => ok.push([n, !!c, e])

// OneBot 归一化形状：图在 images 里（{url,file,name}），attachments 里也有一份
{
  const raw = {
    __onebot: true,
    scope: 'group',
    peer: 'g1',
    sender: 'u1',
    content: '[图片]看看这个',
    msgId: 'm1',
    attachments: [{ url: 'https://example.com/a.png', content_type: 'image/png', file: 'a.png' }],
    images: [{ url: 'https://example.com/a.png', file: 'a.png', name: 'qq-image' }],
  }
  const f = parseRaw(raw)
  T('图片进 f.images', Array.isArray(f.images) && f.images.length === 1 && f.images[0].url === 'https://example.com/a.png', f.images)
  T('附件同时保留', f.attachments.length === 1)
}

// 没图的消息：images 是空数组而不是 undefined（下游不用到处判空）
{
  const f = parseRaw({ __onebot: true, scope: 'c2c', peer: 'u1', sender: 'u1', content: '在吗' })
  T('无图时是空数组', Array.isArray(f.images) && f.images.length === 0, typeof f.images)
}

// 引用别的消息带的图在 msg_elements 里
{
  const f = parseRaw({
    group_openid: 'g2',
    content: '看这张',
    attachments: [],
    msg_elements: [{ attachments: [{ url: 'https://example.com/quote.png' }] }],
  })
  T('引用消息里的图能收集到', f.attachments.length === 1 && String(f.attachments[0].url).includes('quote.png'), f.attachments)
}

let bad = 0
for (const [n, good, e] of ok) { if (good) console.log('OK  ' + n); else { bad++; console.log('FAIL ' + n + '  ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
