# 把项目目录同步到 DSH 真正加载的位置（~/.dsh/plugins/dsh-identity）
#
#   .\scripts\sync-to-deploy.ps1            # 同步
#   .\scripts\sync-to-deploy.ps1 -WhatIf    # 只看会动哪些文件
#   .\scripts\sync-to-deploy.ps1 -Restart   # 同步完提示重启（不会自己重启 DSH）
#
# 为什么需要这一步：DSH 从 ~/.dsh/plugins 加载插件（profile 里的 junction 指向那里），
# 而项目目录在工作区。两边不会自动同步，改完记得跑一次。
#
# 部署目录名 = package.json 里的 name（现在是 dsh-identity，不是老的 dsh-qqbot-refine）

param(
  [switch]$WhatIf,
  [switch]$Restart
)

$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $PSScriptRoot
$pkgText = Get-Content -Raw (Join-Path $src 'package.json')
if ($pkgText -notmatch '"name"\s*:\s*"([^"]+)"') { throw '读不到 package.json 的 name' }
$name = $Matches[1]
$dst = Join-Path $env:USERPROFILE (Join-Path '.dsh\plugins' $name)
$link = Join-Path $env:USERPROFILE (Join-Path '.dsh\profiles\desktop\node_modules' $name)

if (-not (Test-Path $dst)) { throw "部署目录不存在：$dst" }

# 只同步运行需要的文件；docs/ test/ scripts/ .git 不进部署目录
$files = @('index.js', 'client.js', 'panel.html', 'cordis.patch.yml', 'package.json', 'README.md', 'README.en.md', 'LICENSE')

Write-Host "项目： $src"
Write-Host "部署： $dst"
Write-Host ''

# 部署目录里是 CRLF、仓库是 LF，直接比 Hash 会天天「65 个文件都变了」。
# 文本文件按去掉 \r 的内容比，读不了（二进制）再退回 Hash。
function Test-SameFile($srcPath, $dstPath) {
  if (-not (Test-Path $dstPath)) { return $false }
  try {
    $a = ([System.IO.File]::ReadAllText($srcPath)) -replace "`r`n", "`n"
    $b = ([System.IO.File]::ReadAllText($dstPath)) -replace "`r`n", "`n"
    return $a -ceq $b
  } catch {
    return (Get-FileHash $srcPath).Hash -eq (Get-FileHash $dstPath).Hash
  }
}

$changed = 0
foreach ($f in $files) {
  $s = Join-Path $src $f
  if (-not (Test-Path $s)) { continue }
  $d = Join-Path $dst $f
  if (Test-SameFile $s $d) { continue }
  $changed++
  Write-Host ("  ~ " + $f)
  if (-not $WhatIf) { Copy-Item -Force $s $d }
}

$libSrc = Join-Path $src 'lib'
$libDst = Join-Path $dst 'lib'
if (Test-Path $libSrc) {
  # 递归：lib/channel-qq/ 这类子目录以前被漏掉，改了 gate.js 也只在本地生效
  foreach ($item in Get-ChildItem $libSrc -Recurse -File) {
    $rel = $item.FullName.Substring($libSrc.Length + 1)
    $d = Join-Path $libDst $rel
    $dDir = Split-Path $d -Parent
    if (-not (Test-Path $dDir)) { $dDir; if (-not $WhatIf) { New-Item -ItemType Directory -Path $dDir -Force | Out-Null } }
    if (Test-SameFile $item.FullName $d) { continue }
    $changed++
    Write-Host ("  ~ lib/" + $rel)
    if (-not $WhatIf) { Copy-Item -Force $item.FullName $d }
  }
}

# 资源也要同步：新加的工作流/背景图漏了就只在群里炸，本地看一切正常
$asSrc = Join-Path $src 'assets'
$asDst = Join-Path $dst 'assets'
if (Test-Path $asSrc) {
  foreach ($item in Get-ChildItem $asSrc -Recurse -File) {
    $rel = $item.FullName.Substring($asSrc.Length + 1)
    $d = Join-Path $asDst $rel
    if (Test-SameFile $item.FullName $d) { continue }
    $changed++
    Write-Host ("  ~ assets/" + $rel)
    if (-not $WhatIf) {
      $dir = Split-Path -Parent $d
      if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
      Copy-Item -Force $item.FullName $d
    }
  }
}

Write-Host ''
if ($changed -eq 0) { Write-Host '已经是最新，没有需要同步的文件。' }
elseif ($WhatIf) { Write-Host ("将同步 " + $changed + " 个文件（-WhatIf 未写入）") }
else { Write-Host ("已同步 " + $changed + " 个文件。") }

# 自检：加载入口是否指向部署目录
if (Test-Path $link) {
  $t = (Get-Item $link).Target
  if ($t) { Write-Host ("加载入口： " + $t) }
  else { Write-Host '加载入口： 不是 junction（可能是真实目录），请检查' }
} else {
  Write-Host '加载入口： 不存在！profile 里没有 node_modules/dsh-qqbot-refine'
}

if ($Restart) {
  Write-Host ''
  Write-Host '提示：服务端代码变了要重启 DSH 才生效；只有 panel.html / README 变了刷新页面即可。'
}
