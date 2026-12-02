# 交接：大肥鱼 QQ 插件（dsh-identity）

> 写于 2026-12-02，版本 1.9.392。新会话照着这份就能接上。

## 一、这是啥

QQ 机器人插件「大肥鱼」，跑在 DSH 里，主要功能：群聊、画图（ComfyUI）、语音、记事。

| 项 | 值 |
|---|---|
| 源码 | `D:\AI\DeepSeek Harness Workspace\dsh-qqbot-refine` |
| 部署 | `C:\Users\Ranmi\.dsh\plugins\dsh-identity` |
| 远端 | `dsh-identity` → `github.com/Anarrogantcat/dsh-identity` |
| 当前版本 | 1.9.392（最新 commit `9c654cb` 之后又发了 1.9.392） |
| ComfyUI | `http://127.0.0.1:8188`，模型根 `D:\AI\ComfyUI\ComfyUI\ComfyUI\models` |
| 插件里的 comfyRoot | `D:\AI\ComfyUI\ComfyUI`（少一层，注意） |
| 出图目录 | `C:\Users\Ranmi\Pictures\大肥鱼` |
| 硬件 | RTX 5060 Ti 16GB / 31.8GB RAM → 用 FP8 |

## 二、改代码的固定流程

```
改 lib/ 里的文件
  → node --check 语法
  → node test/run-all.mjs        （218 个测试，必须全过）
  → scripts/sync-to-deploy.ps1   （同步到部署目录）
  → 手动核对部署目录是否真的更新了（见「坑」第 1 条）
  → 升版本号（每次 +0.0.1）
  → git add -A && git commit && git push
```

**注意**：`sync-to-deploy.ps1` 有时会漏文件（只同步它判断有差异的）。改完一定要手动比对：

```powershell
$src="D:\AI\DeepSeek Harness Workspace\dsh-qqbot-refine"; $deploy="C:\Users\Ranmi\.dsh\plugins\dsh-identity"
Get-ChildItem "$src\lib" -Recurse -Filter *.js | ForEach-Object {
  $rel=$_.FullName.Substring($src.Length+1); $d=Join-Path $deploy $rel
  $a=(Get-Content -Raw $_.FullName) -replace "`r",""; $b=(Get-Content -Raw $d) -replace "`r",""
  if ($a -ne $b) { "内容不同 $rel" }
}
```

行尾 CRLF/LF 差异不算问题，按上面去 `\r` 比。

**部署后必须让用户完全退出重开 DSH**，热重载不生效。桌面版 `dshm_restart` 不支持。

## 三、画图子系统（重点，改动最多）

### 工作流文件（都在 `assets/comfyui/`）

| 文件 | 用途 | 底模 | 采样器 |
|---|---|---|---|
| `krea2_txt2img.json` | **单段**（「画」） | lustify | KSampler ×1 |
| `krea2_hires.json` | **通用双段**（NSFW 关时「细画」） | lustify | KSamplerAdvanced ×2 + LatentUpscaleBy |
| `krea2_nsfw_hires.json` | **NSFW 双段** | lustify | 同上，模板自带 6 条 LoRA |
| `krea2_nsfw_single.json` | NSFW 单段备用 | lustify | KSampler |

三条主路已统一：**底模 lustify-v10-krea-turbo-fp8 + CLIP qwen3vl_4b_fp8_scaled + VAE sharp_vae_plus_bf16**。

### 分流逻辑（`lib/draw.js` 的 `generate()`）

```
NSFW 开关开着？
├─ 是 → 双段：走 krea2_nsfw_hires.json（不看提示词写什么）
│       单段：走 krea2_txt2img.json
└─ 否 → 双段：走 krea2_hires.json（LoRA 运行时按 defaultLoras 填进 Power Lora Loader）
        单段：走 krea2_txt2img.json
```

### 关键行为（都是用户明确要求过的）

1. **只发 SaveImage 节点的最终图**，不发 Preview 草图（一个工作流有 3 个输出节点，取错就糊）
2. **1K 双段走原版流程**：768×1024 起步 → 放大 1.5 → 1152×1536。逻辑在 `generate()` 里判断 `Math.max(w,h) <= 1280` 则保留模板的 scale_by，否则设 1.0 直出
3. **大图直出**：长边 2560 时不放大（scale_by = 1.0）
4. **不要 batch**：`batch_size` 保持 1。要多张就独立跑多次（随机 seed），最多 3 张
5. **自动画布只在提示词写了构图词时生效**：全身/半身/特写/壁纸 → 对应比例；没写 → 固定 1536×2048
6. **确认卡片整条发**，不拆气泡（`gate.js` 里 `isCard` 判断）
7. **确认文案不复读提示词**，只报尺寸+耗时+能改什么
8. **确认有效期 300 秒**（`pendingSec`）

### 群友的四种回复

| 回复 | 行为 |
|---|---|
| `画` | 单段，默认尺寸 |
| `细画` | 双段精修 |
| `画2` / `画3` | 独立跑 2~3 次，随机种子，全发 |
| `1K` / `2K` | 改尺寸后单段出图 |

## 四、已知的坑

1. **`sync-to-deploy.ps1` 会漏文件** —— 每次改完手动比对部署目录
2. **ComfyUI 一个工作流有多个输出节点** —— 必须优先 SaveImage，别取第一个
3. **`r32()` 的 clamp 上限** —— 改分辨率上限时记得同时看 `Math.min(2048/2560, ...)`
4. **`round64` 会把 1440 变成 1472** —— 用 round32
5. **单字「画」曾进不了生图意图** —— 正则里 `(图|画)` 改成 `(图|画)?` 才算
6. **湿身提示词会被 wetness LoRA 画成乳白液体** —— 要清水得明确写 `clear water`
7. **皮肤细节**：Detailer-KREA2 @1.75 是有效的，再高会有塑料感；放大不会增加细节，只会在生成阶段解决
8. **大量 LoRA 会破坏解剖** —— 13 条以上基本废掉，默认 5~6 条是验证过的量

## 五、时间基线（这台机器实测）

| 配置 | 尺寸 | 耗时 |
|---|---|---|
| 单段 | 768×1024 | 32 秒 |
| 单段 | 1536×2048 | 约 97 秒 |
| 单段 | 1440×2560 | 108 秒 |
| 双段 | 768×1024 → 1152×1536 | 61 秒 |
| 双段 | 1440×2560 | 约 198 秒 |
| 壁纸 | 2560×1440 | 110 秒 |

超时上限 `timeoutMs` 设的 480000（8 分钟）。

## 六、测试与配置

- 测试：`node test/run-all.mjs`，218 个，改行为时同步改对应测试的断言（旧断言经常在文案上翻车）
- 运行时配置：`C:\Users\Ranmi\.dsh\storages\dsh-identity\settings.json`
  - `outDir`、`style`、`baseModel`、`nsfw`、`canvasLongEdge`(2560)、`pendingSec`(300)、`timeoutMs`(480000)
- 默认 LoRA（5 条，全部 1.0 左右）：`krea2filterbypass3`、`Detailer-KREA2@1.75`、`天魔-身材`、`风情万种-风格`、`KNP_000003000`

## 七、还没做的

1. 正常版（NSFW 关）双段 1440×2560 没完整跑完验证过，只验证过 1440×2048（194 秒）
2. `#景别` 命令和部分组合没同步进帮助卡
3. 面板默认 Hyperrealistic 强度 / steps 的取值没定下来

## 八、跟这个人打交道的习惯

- 他会用截图指出问题，图里能看出来的细节自己找
- 不要反复跑同一个测试问他「要不要验证」，他明确说过烦
- 「提交」要等他说了才做
- 他说「按原版来」意思就是别自己加花活，照 ComfyUI 本身的逻辑走
- 文案要像人话，不要助理腔
