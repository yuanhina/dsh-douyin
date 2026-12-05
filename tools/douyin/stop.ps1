param(
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'env.ps1')

# 私信优先：锁在 dm 手里就不许关窗口。真要强关，用 -Force。
$lockScript = Join-Path $PSScriptRoot 'lock.mjs'
$lockJson = (& node $lockScript status 2>&1 | Out-String).Trim()
try { $lock = $lockJson | ConvertFrom-Json } catch { $lock = $null }

if (-not $Force -and $lock -and $lock.lock -and $lock.lock.owner -eq 'dm') {
  "× 私信正在用这个窗口，不关。等它发完再关，或者用 -Force 强关。"
  exit 3
}

# 私信刚用过就别关：dm.mjs 每次发完把 keep-until 往后推十分钟，
# 这段时间内窗口留着，免得搭档刚回一句就得等窗口重开。
$keepFile = Join-Path $DouyinHome '.keep-until'
if (-not $Force -and (Test-Path -LiteralPath $keepFile)) {
  $keep = 0
  try { $keep = [int64](Get-Content -LiteralPath $keepFile -Raw).Trim() } catch { $keep = 0 }
  $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ($keep -gt $nowMs) {
    $left = [math]::Round(($keep - $nowMs) / 1000)
    "× 私信刚用过，窗口再留 ${left} 秒。真要现在关，加 -Force。"
    exit 4
  }
}

$releaseJson = (& node $lockScript release browse 2>&1 | Out-String).Trim()

# 先请 Edge 自己体面退出（Browser.close）。强杀会让配置记成「上次崩溃」，
# 下次启动就弹「还原页面」那块；正常退出就不弹。
$quitScript = Join-Path $PSScriptRoot 'quit-browser.mjs'
if (Test-Path -LiteralPath $quitScript) {
  & node $quitScript $DouyinPort 2>&1 | Out-Null
  $deadline = (Get-Date).AddSeconds(8)
  while ((Get-Date) -lt $deadline -and [bool](Get-NetTCPConnection -LocalPort $DouyinPort -State Listen -ErrorAction SilentlyContinue)) {
    Start-Sleep -Milliseconds 300
  }
}

if (-not [bool](Get-NetTCPConnection -LocalPort $DouyinPort -State Listen -ErrorAction SilentlyContinue)) {
  "√ 已正常退出，端口 $DouyinPort 释放（不会再弹还原页面）"
  exit 0
}

# 一次杀不干净：主进程死了，子进程可能还在，端口照样占着。多来几轮。
$killed = 0
for ($round = 1; $round -le 4; $round++) {
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($DouyinProfile) })
  if ($procs.Count -eq 0) { break }
  foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  $killed += $procs.Count
  Start-Sleep -Milliseconds 1500
  if (-not [bool](Get-NetTCPConnection -LocalPort $DouyinPort -State Listen -ErrorAction SilentlyContinue)) { break }
}

if ($killed -eq 0) {
  "没有在跑的抖音窗口（按配置路径 $DouyinProfile 匹配）"
  $still = [bool](Get-NetTCPConnection -LocalPort $DouyinPort -State Listen -ErrorAction SilentlyContinue)
  if ($still) { "注意：端口 $DouyinPort 仍被别的进程占着" }
  exit 0
}

if ([bool](Get-NetTCPConnection -LocalPort $DouyinPort -State Listen -ErrorAction SilentlyContinue)) {
  "× 已杀 $killed 个进程，但端口 $DouyinPort 还占着"
  exit 1
}
"√ 已关（$killed 个进程），端口 $DouyinPort 释放"
