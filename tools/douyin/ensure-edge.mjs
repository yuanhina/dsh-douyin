/**
 * ensure-edge —— 要用抖音调试窗口时，没开就自己开（2026-12-02）
 *
 * 为什么有它：以前发视频的脚本要求窗口先开着（9222），没开就报错，
 * 我得手动先跑 start.ps1，多一步还容易忘。
 *
 * 用法（脚本里）：
 *   import { ensureEdge } from './ensure-edge.mjs'
 *   const r = await ensureEdge()   // { ok, started, ms }
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const WS = path.dirname(HOME)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const isUp = async (port) => {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1200) })
    return r.ok
  } catch { return false }
}

export async function ensureEdge(port = 9222, waitMs = 25000) {
  const t0 = Date.now()
  if (await isUp(port)) return { ok: true, started: false, ms: 0 }

  const ps = path.join(WS, 'tools', 'douyin', 'start.ps1')
  // 必须同步起：detached 起的 Edge 会被作业对象带走（0x80000003 秒崩），
  // 这是 2026-11-30 就踩过的坑，别改回 spawn detached。
  try {
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps], {
      cwd: WS, timeout: waitMs, encoding: 'utf8',
    })
  } catch { /* start.ps1 返回 2 是"锁被占"，不是错误 */ }

  while (Date.now() - t0 < waitMs) {
    await sleep(1200)
    if (await isUp(port)) return { ok: true, started: true, ms: Date.now() - t0 }
  }
  return { ok: false, started: true, ms: Date.now() - t0, error: `${waitMs} 毫秒内 ${port} 没起来` }
}

// 直接跑：node tools\douyin\ensure-edge.mjs
import { pathToFileURL } from 'node:url'
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const r = await ensureEdge()
  console.log(JSON.stringify(r))
  process.exit(r.ok ? 0 : 1)
}
