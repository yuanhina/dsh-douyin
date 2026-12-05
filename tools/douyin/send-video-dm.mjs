/**
 * 在抖音网页私信里把一段本地视频发给指定好友 —— 2026-11-29 重写
 *
 * 上一版的两个毛病（他 2026-11-29 指出）：
 *   1. 拿「页面上有『示例用户』就点一下」当打开会话，所以每次都撞到他的**主页**；
 *   2. 发完找「发送」文字按钮，找不到就静默失败，还报 ok。
 *
 * 现在改成：先开私信面板（im-entry）→ 点会话 → 只碰输入区的文件框 →
 * 点发送**图标**（.publishBtn / [data-e2e=send-msg-btn]）→ 回读卡片数量变化。
 *
 * 用法：node tools\douyin\send-video-dm.mjs <视频路径> [port] [昵称]
 */
import { HOME } from './paths.mjs'
import fs from 'node:fs'
import { enforceOrExit, ledger } from './channel.mjs'
import { ensureEdge } from './ensure-edge.mjs'

const filePath = process.argv[2]
const port = process.argv[3] || '9222'
const NICK = process.argv[4] || process.env.DOUYIN_NICK || ''
// 通道守卫（2026-11-30 升级）
const GUARD = enforceOrExit(process.argv.slice(2), '视频', NICK)
if (!filePath || !fs.existsSync(filePath)) {
  console.log(JSON.stringify({ ok: false, error: '需要视频路径（且文件要存在）' }))
  process.exit(1)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 懒启动：9222 没开就自己开（2026-12-02）
const edge = await ensureEdge(Number(port))
if (!edge.ok) { console.log(JSON.stringify({ ok: false, error: edge.error || '抖音窗口起不来' })); process.exit(1) }

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const pages = list.filter((t) => t.type === 'page' && /douyin\.com/.test(t.url))
if (!pages.length) { console.log(JSON.stringify({ ok: false, error: '没找到抖音页面' })); process.exit(1) }

let done = null
for (const page of pages) {
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let id = 0
  const pend = new Map()
  const send = (m, p = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })) })
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id) } })
  await new Promise((r) => ws.addEventListener('open', r))
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true }); return r && r.result ? r.result.value : null }
  const click = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }

  const hasIm = await ev(`!!document.querySelector('[data-e2e="im-entry"]')`)
  const hasSend = await ev(`!!document.querySelector('[class*="publishBtn"], [data-e2e="send-msg-btn"]')`)
  if (!hasIm && !hasSend) { ws.close(); continue }   // 这个页面没开私信，跳下一个

  // 1) 私信面板没开就先开
  if (!hasSend) {
    const entry = await ev(`(() => { const e = document.querySelector('[data-e2e="im-entry"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) } })()`)
    if (entry) { await click(entry.x, entry.y); await sleep(2500) }
  }

  // 2) 停在和对方的会话（只在会话列表里找，不去碰主页）
  const conv = await ev(`
  (() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    const els = [...document.querySelectorAll('*')].filter(vis)
      .filter((e) => e.children.length === 0 && (e.innerText || '').trim().includes(${JSON.stringify(NICK)}))
    const cand = els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) } })
      .filter((p) => p.x > innerWidth * 0.5)
    return cand[0] || null
  })()`)
  if (conv) { await click(conv.x, conv.y); await sleep(1500) }

  const ready = await ev(`!!document.querySelector('[class*="publishBtn"], [data-e2e="send-msg-btn"]')`)
  if (!ready) { ws.close(); continue }

  const cardsBefore = await ev(`document.querySelectorAll('[class*="MessageItemFile"], [class*="MessageItemVideo"], video').length`)

  // 3) 只把文件塞进私信面板里的 file input
  await send('DOM.enable', {})
  const doc = await send('DOM.getDocument', { depth: -1, pierce: true })
  const inputs = await send('DOM.querySelectorAll', { nodeId: doc.root.nodeId, selector: 'input[type=file]' })
  let attached = 0
  for (const nid of inputs.nodeIds || []) {
    try { await send('DOM.setFileInputFiles', { files: [filePath], nodeId: nid }); attached += 1 } catch { /* 有的 input 不收视频 */ }
  }
  await sleep(3000)

  // 4) 等「发送文件」确认框，用**真实鼠标**点它的「发送（1）」
  //    —— 2026-11-29 实测：用 dispatchEvent 有时点不动，同一步换真鼠标才发出去
  let rect = null
  for (let i = 0; i < 20 && !rect; i += 1) {
    await sleep(400)
    const s = await ev(`(() => { const b = document.querySelector('[class*="MsgInputSendFileModalbtnSure"]'); if (!b) return ''; const r = b.getBoundingClientRect(); return (r.width > 0 && r.height > 0) ? JSON.stringify({ x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2), t: (b.innerText || '').trim() }) : '' })()`)
    if (s) rect = JSON.parse(s)
  }
  let clicked = false
  if (rect) {
    await click(rect.x, rect.y)
    clicked = true
    await sleep(4000)
  }  const cardsAfter = await ev(`document.querySelectorAll('[class*="MessageItemFile"], [class*="MessageItemVideo"], video').length`)
  done = { ok: cardsAfter > cardsBefore, attached, clicked, cardsBefore, cardsAfter, page: page.id.slice(0, 6) }
  ws.close()
  break
}

if (!done) console.log(JSON.stringify({ ok: false, error: '没有哪个页面开着私信面板（先跑一次 dm.mjs 把面板打开）' }))
else console.log(JSON.stringify(done))
if (done && done.ok) ledger('视频', NICK, filePath, GUARD)
