# 抖音快捷系统 · PowerShell 侧的路径来源。
# 只用本机可见的 Edge，不碰无头浏览器。
#
# 数据目录默认放在「当前工作目录\_douyin」；想放别处就设环境变量 DOUYIN_HOME。
# 端口默认 9222，可用 DOUYIN_PORT 覆盖。

$script:DouyinHere = Split-Path -Parent $PSCommandPath
$DouyinRoot = if ($env:DOUYIN_HOME) { Split-Path -Parent $env:DOUYIN_HOME } else { (Get-Location).Path }
$DouyinHome = if ($env:DOUYIN_HOME) { $env:DOUYIN_HOME } else { Join-Path $DouyinRoot '_douyin' }

$DouyinPort = if ($env:DOUYIN_PORT) { [int]$env:DOUYIN_PORT } else { 9222 }

# Edge 常见安装位置（找不到就自己改这一行）
$DouyinEdge = @(
  'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Microsoft\Edge\Application\msedge.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1

$DouyinProfile = Join-Path $DouyinHome 'edge-debug-profile'
$DouyinShots   = Join-Path $DouyinHome 'shots'
$DouyinScanOut = Join-Path $DouyinHome 'scan-out'
$DouyinUrl     = 'https://www.douyin.com/'
