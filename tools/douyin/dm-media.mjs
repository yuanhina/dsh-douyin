/**
 * 读私信里的图片 / 本地视频。
 * 私信附件不走网页接口，只能把聊天窗口截下来，按气泡位置裁一块出来看。
 * 用法: node tools\douyin\dm-media.mjs [昵称] [端口] [存图前缀]
 *   node tools\douyin\dm-media.mjs 示例用户 9222 C:\...\_douyin\shots\dm-media
 * 输出 JSON：kind=image/video，file=裁出来的图，多张帧时给 frames。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const NICK = process.argv[2] || process.env.DOUYIN_NICK || ''
const PORT = Number(process.argv[3] || 9222)
const OUT = process.argv[4] || `${HOME}/shots/dm-media`
const WS = path.dirname(HOME)
const START = path.join(WS, 'tools', 'douyin', 'start.ps1')

fs.mkdirSync(path.dirname(OUT), { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const portUp = async () => { try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1500) }); return r.ok } catch { return false } }

// 窗口没开就先开（可见窗口，不是无头）
if (!(await portUp())) {
  try { execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', START], { stdio: 'ignore', timeout: 120000 }) } catch { /* 起不来下面会报 */ }
  for (let i = 0; i < 30 && !(await portUp()); i += 1) await sleep(1000)
}
if (!(await portUp())) { console.log(JSON.stringify({ ok: false, error: `端口 ${PORT} 没起来，先跑 start.ps1` })); process.exit(1) }

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin\.com/.test(t.url))
if (!page) { console.log(JSON.stringify({ ok: false, error: '找不到抖音标签页' })); process.exit(1) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pend = new Map()
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { res } = pend.get(m.id); pend.delete(m.id); res(m.result) } })
const send = (m, p = {}) => new Promise((res) => { const mid = ++id; pend.set(mid, { res }); ws.send(JSON.stringify({ id: mid, method: m, params: p })) })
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
const shoot = async (clip, file) => {
  const shot = await send('Page.captureScreenshot', {
    format: 'jpeg', quality: 88,
    ...(clip ? { clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 } } : {}),
  })
  if (!shot || !shot.data) return false
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))
  return true
}

const INPUT_SEL = '[contenteditable="true"], textarea'
const findInput = async () => ev(`
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const el = [...document.querySelectorAll('${INPUT_SEL}')].filter(vis).pop()
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
`)
const findNick = async () => ev(`
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const names = [...document.querySelectorAll('*')]
    .filter(vis)
    .filter(e => e.children.length === 0 && (e.innerText || '').includes(${JSON.stringify(NICK)}))
    .map(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })
    .filter(p => p.x > innerWidth * 0.55)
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

// 打开和这个人的会话
let input = await findInput()
for (let attempt = 0; attempt < 3 && !input; attempt += 1) {
  await openEntry()
  for (let wait = 0; wait < 12 && !input; wait += 1) {
    await sleep(400)
    input = await findInput()
    if (input) break
    const conv = await findNick()
    if (conv && conv.x) { await click(conv.x, conv.y); await sleep(800); input = await findInput() }
  }
}
if (!input) { console.log(JSON.stringify({ ok: false, error: `打不开和「${NICK}」的会话` })); ws.close(); process.exit(1) }

await sleep(600)

// 在消息区里找最后一条媒体：图片认 MessageItemImage 那一坨（或者够大的图），视频认 video
const scan = async () => ev(`
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < innerHeight }
  const inChat = e => { const r = e.getBoundingClientRect(); return r.left > innerWidth * 0.45 }
  const isAvatar = e => /avatar/i.test(e.currentSrc || e.src || '')
  const imgs = [...document.querySelectorAll('img')]
    .filter(vis).filter(inChat).filter(e => !isAvatar(e))
    .filter(e => { const r = e.getBoundingClientRect(); return r.width >= 56 && r.height >= 44 })
    .filter(e => /MessageItemImage|MessageItemEmoji|MessageItemSticker|Emoji|Sticker|commonMyImage|MessageBoxContent/i.test((e.className || '').toString()) || (e.naturalWidth || 0) >= 120)
    .map(e => { const r = e.getBoundingClientRect(); return { kind: 'image', x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom), src: (e.currentSrc || e.src || '').slice(0, 120), nw: e.naturalWidth, nh: e.naturalHeight, cls: (e.className || '').toString().slice(0, 40) } })
  const vids = [...document.querySelectorAll('video')]
    .filter(vis).filter(inChat)
    .map(e => { const r = e.getBoundingClientRect(); return { kind: 'video', x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom), duration: isFinite(e.duration) ? Math.round(e.duration * 10) / 10 : null, paused: e.paused, current: Math.round(e.currentTime * 10) / 10 } })
  const rows = [...document.querySelectorAll('[class*="MessageBoxmessageBox"], [class*="messageMessageBox"]')]
    .filter(vis).filter(inChat)
    .map(e => e.getBoundingClientRect().bottom)
  const lastBottom = rows.length ? Math.round(Math.max(...rows)) : null
  return { imgs, vids, lastBottom }
`)

// 点一下图片/视频之后，看看有没有弹出大图查看器；有就按它裁，没有就按气泡裁
const bigViewer = async () => ev(`
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 200 && r.height > 200 && r.bottom > 0 && r.top < innerHeight }
  const cands = [...document.querySelectorAll('img, video')]
    .filter(vis)
    .filter(e => !/avatar/i.test(e.currentSrc || e.src || ''))
    .map(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), tag: e.tagName } })
    .sort((a, b) => b.width * b.height - a.width * a.height)
  return cands[0] || null
`)

let found = await scan()
if (!found || (!found.imgs?.length && !found.vids?.length)) {
  // 可能还没渲染，等一下再扫一次
  await sleep(1200)
  found = await scan()
}
const imgs = found?.imgs || []
const lastBottom = found?.lastBottom ?? null
const vids = found?.vids || []
if (!imgs.length && !vids.length) {
  console.log(JSON.stringify({ ok: false, error: '会话里没找到图片或视频（也可能是纯文字）', hint: '先让他发一张图再跑' }))
  ws.close()
  process.exit(0)
}

const newest = [...imgs, ...vids].sort((a, b) => b.bottom - a.bottom)[0]

// 先按原位置裁一张（点开之前裁，位置才是准的），再点：图片会弹大图，视频会开始播
const pad = 4
const bubbleClip = { x: Math.max(0, newest.x - pad), y: Math.max(0, newest.y - pad), width: Math.min(700, newest.width + pad * 2), height: Math.min(900, newest.height + pad * 2) }
const preThumb = `${OUT}-bubble.jpg`
await shoot(bubbleClip, preThumb)

const centerX = newest.x + Math.round(newest.width / 2)
const centerY = newest.y + Math.round(newest.height / 2)
await click(centerX, centerY)
await sleep(1400)

const playback = await ev(`
  const pick = () => [...document.querySelectorAll('video')]
    .map(e => ({ e, r: e.getBoundingClientRect() }))
    .filter(x => x.r.width > 200 && x.r.height > 150 && x.r.bottom > 0 && x.r.top < innerHeight)
    .filter(x => isFinite(x.e.duration) && x.e.duration > 0.3)
    .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0]
  // 播放器刚弹出来时 duration 还是 NaN，等两拍
  let best = pick()
  for (let i = 0; i < 6 && !best; i += 1) { best = pick() }
  if (!best) return null
  return {
    duration: Math.round(best.e.duration * 100) / 100,
    rect: { x: Math.round(best.r.x), y: Math.round(best.r.y), width: Math.round(best.r.width), height: Math.round(best.r.height) },
    paused: best.e.paused,
  }
`)

// 点开之后出现了能播的视频 → 走视频分支；否则按图片处理
if (!playback) {
  // 先直接裁气泡（里面可能是缩略图），再点一下看有没有大图查看器
  const thumb = preThumb
  const viewer = await bigViewer()
  let file = thumb
  let used = 'bubble'
  if (viewer && viewer.width > newest.width * 1.5) {
    const vClip = { x: Math.max(0, viewer.x), y: Math.max(0, viewer.y), width: Math.min(1600, viewer.width), height: Math.min(1200, viewer.height) }
    const big = `${OUT}-big.jpg`
    if (await shoot(vClip, big)) { file = big; used = 'viewer' }
  }
  // 看完把大图查看器关掉，别把这窗口留在全屏图上
  try {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await sleep(400)
  } catch { /* ignore */ }
  ws.close()
  const gap = lastBottom ? Math.round(lastBottom - newest.bottom) : null
  console.log(JSON.stringify({ ok: true, kind: 'image', file, thumb, used, rect: newest, size: [newest.nw, newest.nh], gap_to_last: gap, above_last_text: gap !== null && gap > 60 }))
  process.exit(0)
}

// 视频：按「看视频」那张密度表抽帧（跟抖音视频卡片走同一套规矩），超过 36 格就均匀取
const dur = Number(playback.duration) || 0
const step = dur <= 10 ? 0.25 : dur <= 60 ? 1 : dur <= 300 ? 3 : dur <= 1800 ? 10 : 30
let times = []
if (dur > 0) {
  for (let t = 0.1; t < dur; t += step) times.push(Number(t.toFixed(2)))
} else {
  times = [0.2]
}
const MAX_CELLS = 36
if (times.length > MAX_CELLS) {
  const pick = []
  for (let i = 0; i < MAX_CELLS; i += 1) pick.push(times[Math.round((i * (times.length - 1)) / (MAX_CELLS - 1))])
  times = [...new Set(pick)]
}

const rect = playback.rect || { x: newest.x, y: newest.y, width: newest.width, height: newest.height }
const clip = { x: Math.max(0, rect.x), y: Math.max(0, rect.y), width: Math.min(900, rect.width), height: Math.min(900, rect.height) }
const frames = []
for (let i = 0; i < times.length; i += 1) {
  await ev(`
    const v = [...document.querySelectorAll('video')]
      .map(e => ({ e, r: e.getBoundingClientRect() }))
      .filter(x => x.r.width > 200 && x.r.height > 150)
      .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0]
    if (v) { try { v.e.pause() } catch {} ; v.e.currentTime = ${times[i]} }
    return true
  `)
  await sleep(times.length > 20 ? 260 : 420)
  const file = `${OUT}-${String(i + 1).padStart(2, '0')}.jpg`
  if (await shoot(clip, file)) frames.push(file)
}

// 拼一张联系图（同行等高，2 的倍数补齐）
let sheet = null
try {
  const FFMPEG = '' + FFMPEG + ''
  const cols = frames.length > 20 ? 6 : frames.length > 9 ? 4 : frames.length > 4 ? 3 : 2
  const files = [...frames]
  while (files.length % cols !== 0) files.push(files[files.length - 1])
  const inputs = files.flatMap((f) => ['-i', f])
  const parts = files.map((_, i) => `[${i}:v]scale=360:-2[s${i}]`)
  const rows = []
  for (let i = 0; i < files.length; i += cols) {
    const rowParts = []
    for (let k = 0; k < cols; k += 1) rowParts.push(`[s${i + k}]`)
    parts.push(`${rowParts.join('')}hstack=inputs=${cols}[r${i / cols}]`)
    rows.push(`[r${i / cols}]`)
  }
  parts.push(`${rows.join('')}vstack=inputs=${rows.length}[out]`)
  sheet = `${OUT}-sheet.jpg`
  execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex', parts.join(';'), '-map', '[out]', sheet], { stdio: 'ignore' })
} catch { sheet = null }

// 抓完把播放器关掉，别把窗口留在全屏视频上
try {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await sleep(400)
} catch { /* ignore */ }
ws.close()
console.log(JSON.stringify({
  ok: frames.length > 0,
  kind: 'video',
  duration: dur || null,
  step_sec: step,
  frames: frames.length,
  times,
  sheet,
  first_frames: frames.slice(0, 3),
  rect: clip,
}))
