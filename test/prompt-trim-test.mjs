/** 提示词预算测试：别让 SD1.5 的 77 token 静默吞掉半条描述 */
import { estimateTokens, trimPrompt, PROMPT_LIMITS } from '../lib/promptbudget.js'

const ok = []

// 1) 短提示词原样放行
const short = 'masterpiece, best quality, 1girl, blue hair, whale tail'
const r1 = trimPrompt(short, 'sd15')
ok.push(['短的整条保留', r1.trimmed === false && r1.text === short && r1.dropped.length === 0])

// 2) 超长的会被裁，而且说清丢了什么
const long = Array.from({ length: 60 }, (_, i) => 'detail tag number ' + (i + 1)).join(', ')
const r2 = trimPrompt(long, 'sd15')
ok.push(['长的会裁', r2.trimmed === true])
ok.push(['裁完在预算内', estimateTokens(r2.text) <= r2.limit])
ok.push(['丢掉的片段有记录', r2.dropped.length > 0])
ok.push(['保留的在前、丢掉的在后', r2.text.startsWith('detail tag number 1')])

// 3) 中文同样按预算算（CJK 权重更高，更容易被裁）
const zh = Array.from({ length: 50 }, (_, i) => '第' + (i + 1) + '个细节').join('，').replace(/，/g, ', ')
const r3 = trimPrompt(zh, 'sd15')
ok.push(['中文超了也会裁', r3.trimmed === true && r3.dropped.length > 0])

// 4) 架构不同预算不同：Krea2/Z-Image 更宽容，同一条不该被裁
ok.push(['SD1.5 预算就是 75', PROMPT_LIMITS.sd15 === 75])
ok.push(['Krea2 预算更宽', PROMPT_LIMITS.krea2 > PROMPT_LIMITS.sd15])
ok.push(['同一条在 Krea2 上不裁', trimPrompt(long, 'krea2').trimmed === false])

// 5) 边界：空串、没有逗号的长句
ok.push(['空串不炸', trimPrompt('', 'sd15').text === ''])
ok.push(['没有逗号也能裁', trimPrompt('word '.repeat(400), 'sd15').trimmed === true])

// 6) 估算器本身：中文比同字数英文贵
ok.push(['中文估算更贵', estimateTokens('蓝头发鲸鱼尾巴') > estimateTokens('blue hair')])
ok.push(['空串估 0', estimateTokens('') === 0])

console.log('=== 提示词预算测试 ===')
let fail = 0
for (const [n, p] of ok) { console.log((p ? '\u2705 ' : '\u274c ') + n); if (!p) fail++ }
console.log(fail ? ('失败 ' + fail) : '全部通过')
process.exit(fail ? 1 : 0)
