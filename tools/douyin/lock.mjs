/**
 * 抖音窗口的使用权。同一时间只允许一个自动化驱动那个 Edge 窗口。
 * 优先规则：私信（dm）永远高于刷（browse）。dm 可以抢占；browse 抢不到就让路。
 * 用法: node tools\douyin\lock.mjs status|acquire|release [owner]
 * owner: dm | browse
 */
import { HOME } from './paths.mjs'
import fs from 'node:fs'
import path from 'node:path'

const LOCK = `${HOME}/.lock.json`
const TTL_MS = 15 * 60 * 1000
const cmd = process.argv[2] || 'status'
const owner = process.argv[3] || 'browse'

const now = Date.now()
const read = () => {
  try {
    const raw = JSON.parse(fs.readFileSync(LOCK, 'utf8'))
    if (!raw || typeof raw.at !== 'number') return null
    return { ...raw, stale: now - raw.at > TTL_MS }
  } catch { return null }
}
const write = (o) => {
  fs.mkdirSync(path.dirname(LOCK), { recursive: true })
  fs.writeFileSync(LOCK, JSON.stringify({ ...o, at: now, pid: process.pid }, null, 2))
}
const drop = () => { try { fs.unlinkSync(LOCK) } catch {} }

const cur = read()
const live = cur && !cur.stale ? cur : null

if (cmd === 'status') {
  console.log(JSON.stringify({ ok: true, lock: live, stale: cur ? cur.stale : null }, null, 2))
  process.exit(0)
}

if (cmd === 'acquire') {
  if (!live) {
    write({ owner })
    console.log(JSON.stringify({ ok: true, owner, action: 'acquired' }))
    process.exit(0)
  }
  if (live.owner === owner) {
    write({ owner })
    console.log(JSON.stringify({ ok: true, owner, action: 'refreshed' }))
    process.exit(0)
  }
  if (owner === 'dm' && live.owner === 'browse') {
    write({ owner, preempted: 'browse' })
    console.log(JSON.stringify({ ok: true, owner, action: 'preempted', was: live.owner }))
    process.exit(0)
  }
  console.log(JSON.stringify({ ok: false, error: `被「${live.owner}」占着`, lock: live }))
  process.exit(1)
}

if (cmd === 'release') {
  if (!cur) { console.log(JSON.stringify({ ok: true, action: 'no-lock' })); process.exit(0) }
  if (cur.owner !== owner) {
    console.log(JSON.stringify({ ok: false, error: `锁在「${cur.owner}」手里，${owner} 不动它` }))
    process.exit(1)
  }
  drop()
  console.log(JSON.stringify({ ok: true, owner, action: 'released' }))
  process.exit(0)
}

console.log(JSON.stringify({ ok: false, error: 'unknown command' }))
process.exit(1)
