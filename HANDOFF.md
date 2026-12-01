# 交接（2026-12-01 晚）

新会话直接看这页，不用翻旧上下文。

## 现在在哪

- 版本 **1.9.337**，本地部署已生效（`C:\Users\Ranmi\.dsh\plugins\dsh-identity`）
- 仓库 `D:\AI\DeepSeek Harness Workspace\dsh-qqbot-refine`，分支 `feat/p0.5-wiring`
- 远端 `dsh-identity/main` 已到 `8326846`（1.9.335 时），1.9.336 见最后一次提交
- 推法（**schannel 必失败，加 `http.sslBackend=openssl` 就行**，别再只改 HTTP/1.1 白等）：
  `git -c http.sslBackend=openssl -c http.version=HTTP/1.1 push dsh-identity HEAD:main`
- 测试：`node test/run-all.mjs`，**213/213 全绿**，改完必须跑

## 这轮做完了什么（生图相关）

| 功能 | 入口 | 备注 |
|---|---|---|
| 三张帮助卡各自背景 | `#帮助` / `#画帮助`（或 `#帮助 画`）/ `#风格` | 背景在 `assets/help-bg.jpg`、`draw-bg.jpg`、`styles-bg.jpg` |
| 换背景 | `#背景`（带图）、`#背景 默认` | 优先读数据目录 `help-bg.jpg`，不覆盖插件自带 |
| LoRA 清单卡 | `#lora` | 19 条带说明，数据在 `assets/comfyui/lora-notes.json` |
| 叠 LoRA | `#lora 4` / `#lora 4 0.55` / `#lora 清空` | 只认 Krea2 系 |
| 图生图 | 带图 + 描述 | 按风格挑 `krea2_img2img.json` / `sd15_img2img.json` |
| 纠正 | 「重画」「改：…」 | 拿上一张成图当底图重画，构图保留 |
| 固定种子 | `#种子 12345` / `#种子 随机` | 实测生效 |
| 张数 | `#张数 1-4` | 中途失败不会吞前面的图 |
| 去噪 | `#去噪 0.2-0.95` | 图生图强弱 |
| 负面词 | `#负面 加 …` / `#负面 清空` | 追加在末尾 |
| 画历史 | `#画历史`、`#画历史 2` | 每人最近 9 张，内存里（重启清空） |
| 排队提示 | 自动 | 读 ComfyUI `/queue` |
| 失败诊断 | 自动 | 认得出：组合成环 / 名字不在列表 / 架构装错 / 显存 / 超时 / 服务没起 / 取图失败；认不出就说不知道 |
| 质量自检 | 自动 | 细节密度 < 55000/MP 提醒调去噪 |
| 画帮助卡「④ 想画得更准」 | `#画帮助` | 1.9.334 补上 `#种子/#张数/#去噪/#负面/#画历史/#lora` 六条，1.9.335 又加 `#底模` |
| 切底模 | `#底模` / `#底模 2` / `#底模 默认` | 1.9.335；清单从 ComfyUI `/object_info` 现查，按架构自动换工作流（`lib/basemodels.js` 是唯一规则出处） |
| 底模清单缓存 | 自动 | 1.9.336；内存 → 盘上（`<数据目录>/base-models.json`）→ 现查，6 小时才重查一次；启动时顺手热一次；ComfyUI 没起就拿旧清单顶着并标明 |
| 底模清单强刷 | `#底模 刷新` | 1.9.336；装了新模型不想等 6 小时 |
| 画状态 | `#画状态` | 1.9.336 修：以前算了额度却不说话（死命令），现在报 生图开关/ComfyUI 状态/风格/底模/额度 |
| 单条指令小卡 | `#画帮助 <指令>` / `#帮助 <指令>` | 1.9.337；`画/风格/底模/lora/种子/张数/去噪/负面/画历史/背景/画状态` 各一张，数据是 card.js 里的 `CMD_HELP` |
| 看清单 | `#lora` / `#底模` / `#风格` | 生图卡第 ⑤ 段「看清单 / 看状态」专门列这三条（以前和「怎么设」混在一段，容易看漏） |
| Z-Image 图生图 | 带图 + 写实风格 | 1.9.335 补上 `zimage_img2img.json`（以前挑这条路直接「读不到工作流」）；已真跑出图验证 |

## 还没做的（按优先级）

1. ~~把三个 commit 推上去~~ —— 1.9.334 这轮已推完，`dsh-identity/main` = `521c8b8`
2. ~~`#画帮助` 卡面补上 6 条新命令~~ —— 1.9.334 已做完，卡面第 ④ 段「想画得更准」
3. 语义级判断（「脸不像」「手歪了」）**做不到**，本地没有可靠的视觉打分；别再答应「自动看出图哪里不对」
4. 长任务进度只有排队数，没有百分比（ComfyUI 没给进度接口，除非读 WebSocket `progress`）
5. 防止刷屏限流（同一人 N 秒内最多重画 M 次）—— 用户没要，先别加

## 已知的坑（踩过，别再踩）

- **PowerShell 引号地狱**：改 JS 里的中文字符串一律写 `.cjs` 脚本落盘再 `node` 跑，别用 `node -e "..."`，也别用 `.Replace(...)` 拼引号
- **文件是 CRLF**：多行锚点用 `\n` 匹配会 miss，要么用正则 `[\s\S]*?`，要么直接 `edit` 工具按原文替换
- **`hasBg` 的作用域坑**：`existsSync` 原本只在 `getSharp()` 里解构，模块顶层用会 ReferenceError → 已改成 `readFileSync` 试读
- **sharp 不吃 URL 对象**：传字符串路径
- **`seedUsed` 必须先声明再用**：插在 sampler 之前
- **LoRA 插入要先把 model 的消费者收集完**，否则 400 `dependency_cycle`
- 模型名双反斜杠会被拒（`value_not_in_list`），用 `/object_info/LoraLoaderModelOnly` 返回的原始名
- 宿主重启才会刷新帮助卡缓存（`helpCardPath` 在内存里）
- **改完要同步到部署目录**，否则群里还是老行为：`.\scripts\sync-to-deploy.ps1`（`-WhatIf` 先看）。脚本已修：目录名从 `package.json` 的 name 取（现在是 `dsh-identity`，不是老的 `dsh-qqbot-refine`），比内容时去掉 CRLF，不会再天天报「65 个文件都变了」
- 部署目录 `~/.dsh/plugins/dsh-identity`，profile 里 `desktop\node_modules\dsh-identity` 是指过去的 junction；仓库是源，部署是副本，两边不会自动同步
- **底模和架构绑死**：换底模必须同时换工作流，规则只写在 `lib/basemodels.js`（`ARCHS` + `pickWorkflow`）。别在别处再手写 `/krea2/i` 那种正则挑工作流——`zimage_img2img.json` 之前就是缺文件，图生图挑到它直接「读不到工作流」
- **模型名认不出就拒绝**：`archOfModel` 只认得出 sd15/zimage/krea2 三族，`wan2.2/minimax/seedvr` 这类视频放大模型明确排除；名字血统不明的（moody 系列）不猜、不让切
- **切了架构就得换采样参数**：turbo 架构 8 步、SD1.5 要 20+ 步；架构不一致时用该架构的默认值，LoRA 也不带过去（Krea2 的 LoRA 挂 SD1.5 必炸）
- **部署脚本以前漏 assets**：新加的工作流/背景图只在仓库里，群里就炸、本地看着全好。`sync-to-deploy.ps1` 现在连 `assets/` 一起同步
- **底模清单别每问一次就现查**：缓存三层——内存 → `<数据目录>/base-models.json`（6 小时新鲜，14 天内可当旧货顶着用）→ 现查。启动时热一次；`#底模 刷新` 强刷。出图路径完全不碰这里
- **帮助卡有两张**：`#帮助` 是总卡（`helpCardData`）、`#画帮助` 是生图卡（`drawHelpData`）。加命令两边都要补，加完渲染出来看一眼别截断（`helpCardPath` 有内存缓存，宿主不重启看不到新总卡）
- **`#画状态` 曾经是死命令**：算了额度直接 `return true`，一个字不发。改命令时看见 `case` 里只算不说就去补 `say`

## 当前默认（2026-12-01 晚定）

- 默认风格：`realistic_krea2`（写实 Krea2），默认底模：`lustify-v10-krea-turbo-fp8.safetensors`
- 定的依据：6 个 K2 底模 × 3 个代表风格（电影感/古风/超写实 v6）各跑一张，lustify 三列都稳、皮肤质感最强；redcraftHybrid 在超写实那列脸型有崩
- 对比图：`docs/matrix-sheet.png`；单张在 `docs/matrix/`（6 行 × 3 列，行序=官方/lustify/fp8_scaled/int8/red2craft/redcraftHybrid）
- 改之前的配置备份：`settings.json.bak-before-k2default`

## 2026-12-01 晚 新增底模（已验）

- `VXP_Krea2_B031_INT8` / `Moody-Amateur-Mix-V6` / `rimixkv2`：K2 系，**实测出图 + 挂 LoRA 成功**
- `moodyWildMixZIBZID`：Z-Image 系，实测出图（Z 系没有专属 LoRA，不挂）
- 仍在 `diffusion_models` 但**不是底模**：`Moody-Moss-Mix-V6`（带 video 分支）、`seedvr2`、`wan2.2` 四份、`moodyRealMix_xhsEdition`（血统不明）
- 放错位置的 K2 LoRA `breasts-view-from-behind_Krea2_V1.0` 已从 diffusion_models 移回 loras
- 名字识别已扩：`krea/vxp/rimix/amateur-mix` → Krea2，`zibzi` → Z-Image
## 用户偏好（别忘）

- 用户可见叫「**风格**」，不是「画风」
- 帮助卡里不出现「QQ 机器人」字样
- 种质量词时**用户写的优先**，别被套话挤掉
- 生图和纠正都是本地零成本，**不挂饭钱**（这条争过一轮，结论是别加）
- 说得具体就给具体答案，别写免责声明；做不到就说做不到
