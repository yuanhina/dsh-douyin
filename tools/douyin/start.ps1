param(
  [switch]$Recommend,
  [int]$WaitSec = 15
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'env.ps1')

function Test-DouyinPort {
  [bool](Get-NetTCPConnection -LocalPort $DouyinPort -State Listen -ErrorAction SilentlyContinue)
}

New-Item -ItemType Directory -Force -Path $DouyinShots, $DouyinScanOut | Out-Null

# 私信优先：拿不到窗口使用权就不许刷。
$lockScript = Join-Path $PSScriptRoot 'lock.mjs'
$lockJson = (& node $lockScript acquire browse 2>&1 | Out-String).Trim()
try { $lock = $lockJson | ConvertFrom-Json } catch { $lock = $null }
if (-not $lock -or -not $lock.ok) {
  "× 窗口被占：$($lockJson)"
  "  先处理私信，等它放开再刷（这是优先级规定，不是出错）。"
  exit 2
}

if (-not (Test-DouyinPort)) {
  if (-not (Test-Path -LiteralPath $DouyinEdge)) { "× Edge 不在：$DouyinEdge"; exit 1 }

  # 我们每次都是强杀进程，Edge 下次启动会以为上次崩了，弹「还原页面」那一块。
  # 起之前把配置里的崩溃标记改回正常，再加上不显示恢复气泡的开关。
  $prefs = Join-Path $DouyinProfile 'Default\Preferences'
  if (Test-Path -LiteralPath $prefs) {
    try {
      $raw = [IO.File]::ReadAllText($prefs)
      $fixed = $raw.Replace('"exit_type":"Crashed"', '"exit_type":"Normal"').Replace('"exited_cleanly":false', '"exited_cleanly":true')
      if ($fixed -ne $raw) { [IO.File]::WriteAllText($prefs, $fixed, (New-Object System.Text.UTF8Encoding($false))) }
    } catch { /* 改不动就算了，靠下面的启动开关 */ }
  }

  $edgeArgs = @(
    "--remote-debugging-port=$DouyinPort"
    "--user-data-dir=$DouyinProfile"
    "--disable-session-crashed-bubble"
    "--hide-crash-restore-bubble"
    $DouyinUrl
  )
  Start-Process -FilePath $DouyinEdge -ArgumentList $edgeArgs
  $deadline = (Get-Date).AddSeconds($WaitSec)
  while (-not (Test-DouyinPort) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
}

if (-not (Test-DouyinPort)) { "× $WaitSec 秒内 9222 没起来"; exit 1 }

try {
  $tabs = Invoke-RestMethod "http://127.0.0.1:$DouyinPort/json/list" -TimeoutSec 5
} catch {
  "× 端口通了但 CDP 连不上：$($_.Exception.Message)"
  exit 1
}

$pages = @($tabs | Where-Object { $_.type -eq 'page' })
$douyinPage = @($pages | Where-Object { $_.url -match 'douyin' }) | Select-Object -First 1
if (-not $douyinPage) { $douyinPage = $pages | Select-Object -First 1 }

"√ 端口 $DouyinPort 就绪"
"  页面：$($douyinPage.title)"
"  $($douyinPage.url)"

if ($Recommend) {
  $script = Join-Path $PSScriptRoot 'open-recommend.mjs'
  if (Test-Path -LiteralPath $script) {
    Start-Sleep -Seconds 2
    & node $script $DouyinPort
  } else {
    "  （缺 open-recommend.mjs，跳过切推荐）"
  }
}
