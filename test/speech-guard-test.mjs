/** 别用第三人称叫自己：复读别人句式要拦下 */
const S = await import(new URL('../lib/speech.js', import.meta.url).href)
const ok = []
const T = (n, pass, e) => ok.push([n, pass, e])
T('「大肥鱼，你还没回…」要被拦', S.isSelfAddress('大肥鱼，你还没回智械危机那茬呢。'))
T('「鲸鱼娘：」也要被拦', S.isSelfAddress('鲸鱼娘：这话我不接'))
T('带别名也能拦', S.isSelfAddress('阿鱼，你说呢', ['阿鱼']))
T('正常第一人称不拦', S.isSelfAddress('本鱼觉得这事儿有点意思') === false)
T('提到别人名字不拦', S.isSelfAddress('老王，你昨天说的那个我记住了') === false)
T('空串不拦', S.isSelfAddress('') === false)
let bad = 0
for (const [n, pass, e] of ok) { if (pass) console.log('OK   ' + n); else { bad++; console.log('FAIL ' + n + ' ' + JSON.stringify(e)) } }
console.log(bad ? ('失败 ' + bad) : '全部通过')
process.exit(bad ? 1 : 0)
