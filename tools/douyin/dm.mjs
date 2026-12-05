/**
 * 通过本机可见的 Edge 窗口（调试端口 9222）给指定好友发一条文字私信。
 * 不用无头浏览器：全程在你能看见的那个 Edge 窗口里点。
 * 用法: node tools\douyin\dm.mjs "<正文>" [昵称] [端口] [--dry]
 *
 * 私信优先级最高：窗口关着就自己起一个；刷的那轮占着就把它顶掉。
 * 聊完不立刻关窗：每次私信把 `_douyin\.keep-until` 往后推 5 分钟，
 * 由 idle-close.mjs 到期后再关，免得你每发一条都要重新开窗口。
 */
import { HOME, HERE } from './paths.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { enforceOrExit, ledger } from './channel.mjs'
import { ensureEdge } from './ensure-edge.mjs'

const argv = process.argv.slice(2)
const startedAt = Date.now()
const DRY = argv.includes('--dry')
// 通道守卫：不是刚进来的私信，就必须带 --why，并记账（2026-11-30 升级）
const GUARD = DRY ? { via: 'dry', why: '' } : enforceOrExit(argv, '私信', '')
const positional = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--why' || a === '--relay-file') { i += 1; continue }   // 带值的开关，别把它的值当位置参数（2026-12-02：--why 的理由被当成端口，起不来 NaN）
  if (a.startsWith('--')) continue
  positional.push(a)
}
const TEXT = String(positional[0] || '').replace(/\r?\n+/g, '　')   // 换行会被当成回车，一条变几条（2026-12-01 踩过）
const NEEDLE = TEXT.slice(0, 24)
const NICK = positional[1] || process.env.DOUYIN_NICK || ''
const PORT = Number(positional[2]) || 9222
const SHOT = `${HOME}/shots/dm-last.jpg`
const OUTDIR = path.dirname(SHOT)
const KEEP = `${HOME}/.keep-until`
const CLOSER_PID = `${HOME}/.closer.pid`
const CLOSER = `${HERE}/idle-close.mjs`

/* 续一次 5 分钟；顺手保证「空闲关窗」那个进程在跑。 */
function keepWindowAlive(minutes = 10) {
  try { fs.writeFileSync(KEEP, String(Date.now() + minutes * 60_000)) } catch { /* ignore */ }
  let alive = false
  try {
    const pid = Number(fs.readFileSync(CLOSER_PID, 'utf8').trim())
    if (pid) { process.kill(pid, 0); alive = true }
  } catch { /* 没在跑 */ }
  if (!alive) {
    try { spawn('node', [CLOSER], { detached: true, stdio: 'ignore' }).unref() } catch { /* ignore */ }
  }
}
const LOCK_SCRIPT = `${HERE}/lock.mjs`
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PROFILE = `${HOME}/edge-debug-profile`

if (!TEXT) { console.log(JSON.stringify({ ok: false, error: '需要正文' })); process.exit(1) }
fs.mkdirSync(OUTDIR, { recursive: true })

// 私信优先级最高：刷的那轮要是占着窗口，直接把它顶掉。
let preempted = null
try {
  const acquired = JSON.parse(execFileSync('node', [LOCK_SCRIPT, 'acquire', 'dm'], { encoding: 'utf8' }).trim())
  if (!acquired.ok) throw new Error(acquired.error || 'lock denied')
  if (acquired.action === 'preempted') preempted = acquired.was
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: `拿不到窗口使用权：${String(error.message || error).slice(0, 120)}` }))
  process.exit(1)
}
const releaseLock = () => { try { execFileSync('node', [LOCK_SCRIPT, 'release', 'dm'], { encoding: 'utf8' }) } catch { /* 释放失败不阻断 */ } }
process.on('exit', releaseLock)
process.on('SIGINT', () => { releaseLock(); process.exit(130) })

const portUp = async () => { try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); return r.ok } catch { return false } }

// 窗口没开就自己起，别指望刷轮给我留着。
// 9222 走 ensure-edge（同步起；detached 起的 Edge 会被作业对象带走，2026-11-30 踩过）。别的端口没这层，仍用 spawn。
let launchedByMe = false
if (!(await portUp())) {
  if (PORT === 9222) {
    const r = await ensureEdge(PORT)
    launchedByMe = Boolean(r.started)
  } else {
    spawn(EDGE, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, 'https://www.douyin.com/'], { detached: true, stdio: 'ignore' }).unref()
    launchedByMe = true
  }
  const deadline = Date.now() + 20000
  while (Date.now() < deadline && !(await portUp())) await new Promise((r) => setTimeout(r, 500))
}

if (!(await portUp())) {
  console.log(JSON.stringify({ ok: false, error: `起不来 ${PORT}，窗口没开成` }))
  process.exit(1)
}

const killWindow = () => {
  // 复用 stop.ps1（它有多轮杀进程的逻辑），-Force 表示这时候锁已经放开了。
  try {
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      `${HERE}/stop.ps1`, '-Force'], { stdio: 'ignore', timeout: 60000 })
  } catch { /* 关不掉就算了 */ }
}

let list
try {
  list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
} catch (error) {
  if (launchedByMe) killWindow()
  console.log(JSON.stringify({ ok: false, error: `连不上 ${PORT}：${String(error.message || error).slice(0, 60)}` }))
  process.exit(1)
}
const page = list.find((t) => t.type === 'page' && /douyin/.test(t.url))
if (!page) {
  if (launchedByMe) killWindow()
  console.log(JSON.stringify({ ok: false, error: '没找到抖音页面' }))
  process.exit(1)
}

// 确保落在聊天页：不在 /chat 就用 CDP 在当前标签里导航过去（**绝不新开标签**——
// 2026-12-04 他问「怎么又乱开标签」：在视频页上跑会盲点带名字的元素，在视频页那就是作者名，
// 点开就是「源的主页」新标签；这里只复用现有标签）
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pend = new Map()
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { res } = pend.get(m.id); pend.delete(m.id); res(m.result) } })
const send = (m, p = {}) => new Promise((res) => { const mid = ++id; pend.set(mid, { res }); ws.send(JSON.stringify({ id: mid, method: m, params: p })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// 2026-12-04：在视频页/作者页上跑 dm.mjs 会盲点带名字的元素 → 点开「源的主页」新标签。
// 这里先把它拉回抖音首页（dm.mjs 原来的设计就是靠首页「消息」入口弹出右侧会话面板，
// 会话列表在右半边；导航到 /chat 会把布局变成左侧列表，反而找不到会话——实测过）。
try {
  const cur = await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })
  const href = String((cur && cur.result && cur.result.value) || '')
  // 只在「视频页/作者页」才导航回首页——首页/精选页/聊天页都不动，否则每次回复都会把聊天面板关掉重开（他 2026-12-04 问的正是这个）
  if (/\/video\/|\/user\//.test(href) || !/douyin\.com/.test(href)) {
    await send('Page.enable', {})
    await send('Page.navigate', { url: 'https://www.douyin.com/' })
    for (let i = 0; i < 30; i += 1) {
      await sleep(400)
      const r = await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })
      if (!/\/video\/|\/user\//.test(String((r && r.result && r.result.value) || ''))) break
    }
    await sleep(1500)
  }
} catch { /* 导航失败就按老路走 */ }
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `JSON.stringify((() => { ${expr} })())`, returnByValue: true })
  if (r.exceptionDetails) return { error: String(r.exceptionDetails.exception?.description || '').slice(0, 200) }
  try { return JSON.parse(r.result.value) } catch { return null }
}
const click = async (x, y) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
}

const INPUT_SEL = '[contenteditable="true"], textarea'

const findInput = async () => ev(`
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const el = [...document.querySelectorAll('${INPUT_SEL}')].filter(vis).pop()
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), cls: (el.className || '').toString().slice(0, 40) }
`)

// 1) 打开消息面板并选会话（面板刚开时列表还没渲染，要轮询等）
// 2026-12-04：/chat 页会话列表在左边、名字节点本身就是可点目标；首页的消息面板在右半边。
// 所以不再按 x 过滤，只要求「文本以昵称开头」，避免点到正文里出现的同一个词。
const findNick = async () => ev(`
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const nick = '${NICK.replace(/'/g, "\\'")}'
  const names = [...document.querySelectorAll('*')]
    .filter(vis)
    .filter(e => e.children.length === 0 && (e.innerText || '').trim().startsWith(nick))
    .map(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })
    .filter(p => p.x > 0 && p.y > 40)
  return names[0] || null
`)

const openEntry = async () => {
  const entry = await ev(`
    const e = document.querySelector('[data-e2e="im-entry"]')
    if (!e) return null
    const r = e.getBoundingClientRect()
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
  `)
  if (entry && entry.x) { await click(entry.x, entry.y); return true }
  return false
}

let input = await findInput()
for (let attempt = 0; attempt < 3 && !input; attempt += 1) {
  await openEntry()
  for (let wait = 0; wait < 12 && !input; wait += 1) {
    await sleep(400)
    input = await findInput()
    if (input) break
    const conv = await findNick()
    if (conv && conv.x) {
      await click(conv.x, conv.y)
      await sleep(800)
      input = await findInput()
    }
  }
}

if (!input) { console.log(JSON.stringify({ ok: false, error: `打不开和「${NICK}」的会话` })); ws.close(); process.exit(1) }

if (DRY) {
  console.log(JSON.stringify({ ok: true, dry: true, to: NICK, input_found: true, launched_window: launchedByMe, preempted_browse: preempted }))
  ws.close()
  if (launchedByMe) killWindow()
  process.exit(0)
}

// 3) 聚焦输入框并写入正文（insertText 走真实输入路径，React 能收到）
await click(input.x, input.y)
await sleep(250)
await ev(`
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const el = [...document.querySelectorAll('${INPUT_SEL}')].filter(vis).pop()
  if (el) { el.focus(); const sel = window.getSelection(); const range = document.createRange(); range.selectNodeContents(el); range.collapse(false); sel.removeAllRanges(); sel.addRange(range) }
  return true
`)
await send('Input.insertText', { text: TEXT })
await sleep(300)

const typed = await ev(`
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const el = [...document.querySelectorAll('${INPUT_SEL}')].filter(vis).pop()
  return el ? (el.innerText || el.value || '').trim() : ''
`)

// 4) 回车发送（发送按钮按颜色找不到，回车最稳）
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
await sleep(1200)

// 5) 回读：正文在消息区里出现了才算发出去（冷启动时渲染慢，多等两拍）
let readback = null
for (let round = 0; round < 4; round += 1) {
  readback = await ev(`
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    const needle = ${JSON.stringify(NEEDLE)}
    const hits = [...document.querySelectorAll('div,span,p')].filter(vis).filter(e => (e.innerText || '').includes(needle))
    const inputEl = [...document.querySelectorAll('${INPUT_SEL}')].filter(vis).pop()
    return {
      appeared: hits.length > 0,
      hits: hits.length,
      inputLeft: inputEl ? (inputEl.innerText || inputEl.value || '').trim().length : -1
    }
  `)
  if (readback && readback.appeared) break
  await sleep(700)
}

const SHOT_ON = argv.includes('--shot')
if (SHOT_ON) {
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 })
  fs.writeFileSync(SHOT, Buffer.from(shot.data, 'base64'))
}

const norm = (s) => (s || '').replace(/[\u200b\u200c\u200d\ufeff]/g, '').replace(/\s+/g, '').trim()
console.log(JSON.stringify({
  ok: Boolean(readback && readback.appeared && readback.inputLeft <= 2),
  to: NICK,
  typed_len: norm(typed).length,
  matched: norm(typed) === norm(TEXT),
  preempted_browse: preempted,
  ms: Date.now() - startedAt,
  readback,
  shot: SHOT_ON ? SHOT : null
}, null, 2))
const okSend = Boolean(readback && readback.appeared && readback.inputLeft <= 2)
if (!DRY && okSend) ledger('私信', NICK, TEXT, GUARD)
ws.close()
releaseLock()
// 聊完不关窗：续 5 分钟，空闲了由 idle-close.mjs 收。刷视频那轮照旧刷完就关。
keepWindowAlive(10)
