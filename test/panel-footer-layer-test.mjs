/**
 * 面板层级回归（issue #5）：底部操作条必须盖在 <main> 上面。
 *
 * 症状：保存按钮亮着但点不动，DevTools 里鼠标命中的是 main（1120×1095）而不是 footer（1120×58）。
 * 成因：尾声那段 `header,main{position:relative;z-index:1}` 给 main 建了 z-index 1 的层，
 * footer 是 position:fixed 但 z-index:auto（=0），于是被正文盖住、连点击都被 main 接走。
 *
 * 这里只做静态断言（jsdom 不算绘制顺序，也跑不了 Electron）：
 *  - footer 必须声明 z-index
 *  - footer 的 z-index 必须大于 main 的
 */
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../panel.html', import.meta.url), 'utf8')
const ok = []
const A = (n, c, e) => ok.push([n, !!c, e])

/** 取某选择器所有规则块里的某属性（后出现的覆盖前面的，跟 CSS 级联一致） */
function lastDecl(selector, prop) {
  const re = new RegExp('(^|\\n)\\s*' + selector + '\\s*\\{([^}]*)\\}', 'g')
  let v = ''
  let m
  while ((m = re.exec(html))) {
    const hit = m[2].match(new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;}]+)'))
    if (hit) v = hit[1].trim()
  }
  return v
}

const z = (sel) => {
  const raw = lastDecl(sel, 'z-index')
  return raw ? Number(raw) : null
}

const mainZ = z('header,main') ?? z('main')
const footerZ = z('footer')

A('main 仍然声明了 z-index（诊断前提）', mainZ !== null, { mainZ })
A('footer 声明了 z-index', footerZ !== null, { footerZ })
A('footer 层级高于 main', footerZ !== null && mainZ !== null && footerZ > mainZ, { mainZ, footerZ })

// 底栏仍是 fixed：不然 z-index 再大也只是把正文顶下去，不是盖在上面
A('footer 仍是 position:fixed', lastDecl('footer', 'position') === 'fixed', { position: lastDecl('footer', 'position') })

// 底栏留白：main 的 padding-bottom 要够，否则滚到底按钮仍被盖
const padBottom = (() => {
  const re = /\n\s*main\{([^}]*)\}/g
  let v = ''
  let m
  while ((m = re.exec(html))) {
    const hit = m[1].match(/padding(?:-bottom)?\s*:\s*([^;}]+)/)
    if (hit) v = hit[1]
  }
  const px = v.match(/(\d+)px\s*$/)
  return px ? Number(px[1]) : null
})()
A('main 底部留白 ≥ 80px（按钮不被内容压住）', padBottom !== null && padBottom >= 80, { padBottom })

console.log('=== 面板底栏层级（issue #5 回归）测试 ===')
let fail = 0
for (const [n, p, e] of ok) {
  console.log((p ? 'OK  ' : 'FAIL ') + n + (p ? '' : '   ' + JSON.stringify(e ?? null).slice(0, 160)))
  if (!p) fail++
}
console.log(fail ? ('失败 ' + fail) : ('全部通过 ' + ok.length + '/' + ok.length))
process.exitCode = fail ? 1 : 0
