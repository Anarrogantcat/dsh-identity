/**
 * 底模册测试：架构认得出、工作流齐、换架构的规则不被写回旧路子。
 * 只测纯逻辑和文件结构，不连 ComfyUI（那台起没起不该决定测试红绿）。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = new URL('../', import.meta.url).href
const M = await import(base + 'lib/basemodels.js')
const { ARCHS, archOfModel, archOfWorkflow, pickWorkflow, resolveBaseModel, describeModel, shortModelName, workflowPresent } = M

const ok = []
const wfDir = fileURLToPath(new URL('../assets/comfyui/', import.meta.url))
const readWf = (f) => JSON.parse(readFileSync(wfDir + f, 'utf8'))

// 1) 三副在用的底模各自归对架构
ok.push(['anything-v5 归 SD1.5', archOfModel('anything-v5-PrtRE.safetensors') === 'sd15'])
ok.push(['Z-Image 归 zimage', archOfModel('z_image_turbo_bf16.safetensors') === 'zimage'])
ok.push(['Krea2 官方 turbo 归 krea2', archOfModel('krea2TurboOfficialComfy_krea2TurboFp8.safetensors') === 'krea2'])
ok.push(['redcraft 系列认成 Krea2', archOfModel('redcraftHybridH3A2A_30Krea2.safetensors') === 'krea2'])
ok.push(['名字里写 krea-turbo 的也认成 Krea2', archOfModel('lustify-v10-krea-turbo-fp8.safetensors') === 'krea2'])

// 2) 认不出的必须拒（宁可拒绝也不瞎塞模型名）
ok.push(['视频/放大模型不算底模', archOfModel('wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors') === null])
ok.push(['seedvr2 不当底模', archOfModel('seedvr2_7b_sharp_int8_convrot.safetensors') === null])
ok.push(['血统不明的模型不认', archOfModel('moodyRealMix_xhsEdition.safetensors') === null])
ok.push(['空名字返回 null', archOfModel('') === null && resolveBaseModel('') === null])
ok.push(['认不出的配置值不生效', resolveBaseModel('moodyRealMix_xhsEdition.safetensors') === null])

// 3) 每条工作流都真的在文件里（装机漏文件能当场发现）
for (const [k, a] of Object.entries(ARCHS)) {
  ok.push([k + ' 文生图工作流在', workflowPresent(a.txt)])
  ok.push([k + ' 图生图工作流在', workflowPresent(a.img)])
}

// 4) 工作流 → 架构，以及按图生图挑文件
ok.push(['archOfWorkflow 认 krea2', archOfWorkflow('krea2_txt2img.json') === 'krea2'])
ok.push(['archOfWorkflow 认 zimage', archOfWorkflow('zimage_img2img.json') === 'zimage'])
ok.push(['archOfWorkflow 认 sd15', archOfWorkflow('sd15_txt2img.json') === 'sd15'])
ok.push(['不认识的按 sd15 兜底', archOfWorkflow('') === null && pickWorkflow('') === 'sd15_txt2img.json'])
ok.push(['图生图挑对应那条',
  pickWorkflow('krea2', { withRef: true }) === 'krea2_img2img.json'
  && pickWorkflow('zimage', { withRef: true }) === 'zimage_img2img.json'
  && pickWorkflow('sd15', { withRef: true }) === 'sd15_img2img.json'])

// 5) 结构：每条工作流都得有 KSampler + 一个底模加载节点
for (const [k, a] of Object.entries(ARCHS)) {
  for (const f of [a.txt, a.img]) {
    const wf = readWf(f)
    const types = Object.values(wf).map((n) => n.class_type)
    const loader = types.includes('CheckpointLoaderSimple') || types.includes('UNETLoader')
    const ksampler = Object.fromEntries(Object.entries(wf).filter(([, n]) => n.class_type === 'KSampler'))
    const sampler = Object.values(ksampler)[0]
    ok.push([f + ' 有底模加载节点', loader])
    ok.push([f + ' 有 KSampler 且在已装的底模上采样', !!sampler && types.includes('UNETLoader') === !types.includes('CheckpointLoaderSimple')])
    // 采样器的 model 必须指到底模（或它后面的处理节点），不能指空
    const modelLink = sampler?.inputs?.model
    ok.push([f + ' sampler.model 有来源', Array.isArray(modelLink) && !!wf[String(modelLink[0])]])
  }
}

// 6) 图生图工作流必须吃 LoadImage 且节点 id 是 1（draw.js 里写死 wf['1'].inputs.image）
for (const [k, a] of Object.entries(ARCHS)) {
  const wf = readWf(a.img)
  ok.push([k + ' 图生图有 LoadImage#1', wf['1']?.class_type === 'LoadImage'])
  const sampler = Object.values(wf).find((n) => n.class_type === 'KSampler')
  const latentSrc = wf[String(sampler?.inputs?.latent_image?.[0])]
  ok.push([k + ' 图生图 latent 来自 VAEEncode', latentSrc?.class_type === 'VAEEncode'])
}

// 7) 底模切换后采样参数来自本架构（别拿 turbo 的 8 步去跑 SD1.5）
ok.push(['SD1.5 默认步数够用', ARCHS.sd15.defaults.steps >= 18])
ok.push(['turbo 架构默认低步数', ARCHS.zimage.defaults.steps <= 10 && ARCHS.krea2.defaults.steps <= 10])
ok.push(['cfg 与架构匹配', ARCHS.sd15.defaults.cfg > 1 && ARCHS.zimage.defaults.cfg === 1])

// 8) 展示用的小工具
ok.push(['验过的标 verified', describeModel('anything-v5-PrtRE.safetensors').verified === true])
ok.push(['没验过的标出来', describeModel('krea2_turbo_未验证.safetensors').verified === false])
ok.push(['验过的 K2 都标了验证', ['krea2_turbo_fp8_scaled', 'krea2_turbo_anime_fp8_e4m3', 'VXP_Krea2_B031_INT8', 'Krea2RedMix3.0-fp8-scaled-ComfyUI', 'Krea2RedMix3.0-ComfyUI-nvfp4'].every((n) => describeModel(n + '.safetensors').verified === true)])
ok.push(['长名字会截断', shortModelName('krea2TurboOfficialComfy_krea2TurboFp8.safetensors').length <= 28])

// 9) 清单缓存：新鲜度说人话，缓存窗口别小于一小时（不然等于每次都查）
const { cacheAgeText, CACHE_TTL_MS } = M
ok.push(['没查过就说没查过', cacheAgeText(0) === '没查过'])
ok.push(['刚查的能认出来', cacheAgeText(Date.now() - 5000) === '刚查的'])
ok.push(['几分钟前说分钟', /分钟前查的/.test(cacheAgeText(Date.now() - 7 * 60 * 1000))])
ok.push(['几小时前说小时', /小时前查的/.test(cacheAgeText(Date.now() - 3 * 3600 * 1000))])
ok.push(['缓存窗口够长（不会每次都查）', CACHE_TTL_MS >= 60 * 60 * 1000])

console.log('=== 底模册测试 ===')
let fail = 0
for (const [n, p] of ok) { console.log((p ? '\u2705 ' : '\u274c ') + n); if (!p) fail++ }
console.log(fail ? ('失败 ' + fail) : '全部通过')
process.exit(fail ? 1 : 0)
