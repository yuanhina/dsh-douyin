/**
 * 空闲关窗：私信聊完不要立刻关，留 5 分钟。
 * 每次私信都会把 `_douyin\.keep-until` 往后推；这个进程每 20 秒看一眼，
 * 到期了、而且没人占着窗口（dm / browse 锁都空着）才关。
 * 由 dm.mjs 在后台拉起，不需要手动跑。
 */
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const WS = path.dirname(HOME)
const KEEP = WS + '\\_douyin\\.keep-until'
const PIDFILE = WS + '\\_douyin\\.closer.pid'
const LOG = WS + '\\_douyin\\idle-close.log'
const LOCK_SCRIPT = WS + '\\tools\\douyin\\lock.mjs'
const STOP_SCRIPT = WS + '\\tools\\douyin\\stop.ps1'

const log = (msg) => {
  try { fs.appendFileSync(LOG, `${new Date().toISOString()}  ${msg}\n`) } catch { /* ignore */ }
}
const portUp = async () => {
  try { const r = await fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(1500) }); return r.ok } catch { return false }
}
const readKeep = () => {
  try { return Number(fs.readFileSync(KEEP, 'utf8').trim()) || 0 } catch { return 0 }
}
const lockOwner = () => {
  try {
    const out = execFileSync('node', [LOCK_SCRIPT, 'status'], { encoding: 'utf8' })
    const json = JSON.parse(out)
    return json && json.lock ? json.lock.owner : null
  } catch { return null }
}

fs.writeFileSync(PIDFILE, String(process.pid))
log('started')

for (;;) {
  await new Promise((r) => setTimeout(r, 20000))

  if (!(await portUp())) {
    log('port 9222 down, exit')
    fs.rmSync(PIDFILE, { force: true })
    fs.rmSync(KEEP, { force: true })
    process.exit(0)
  }

  const until = readKeep()
  const left = until - Date.now()
  if (!until || left > 0) { log(`wait left=${Math.round(left / 1000)}s`); continue }

  const owner = lockOwner()
  if (owner) { log(`expired but lock=${owner}, wait`); continue }

  log('expired and free, closing')
  try {
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', STOP_SCRIPT, '-Force'], { stdio: 'ignore', timeout: 60000 })
  } catch { /* 关不掉就等下一轮 */ }
  fs.rmSync(KEEP, { force: true })
  fs.rmSync(PIDFILE, { force: true })
  log('closed, exit')
  process.exit(0)
}
