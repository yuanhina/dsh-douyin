/**
 * dm-emoji —— 把私信里最后一个表情包的**原图**取下来（2026-12-02）
 *
 * 为什么单独写：`dm-media.mjs` 对表情会去点开大图，而那一步抓歪（截到上一张视频画面）；
 * 直接拿 img 的 src 用 Node 下载又被 403（抖音要 referer）。
 * 正解是在**页面里同源 fetch**，转 base64 带回来存盘——referer、cookie 都现成。
 *
 * 用法：node tools\douyin\dm-emoji.mjs [昵称] [端口]
 * 产物：_douyin\shots\emoji-orig.<png|jpg|gif|webp>
 */
import fs from 'node:fs'
import path from 'node:path'

const WS = path.dirname(HOME)
const NICK = process.argv[2] || process.env.DOUYIN_NICK || ''
const PORT = process.argv[3] || '9222'
const OUT_DIR = path.join(WS, '_douyin', 'shots')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin\.com/.test(t.url || ''))
if (!page) { console.log(JSON.stringify({ ok: false, error: '没有抖音页面' })); process.exit(1) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
const send = (method, params = {}) => new Promise((res) => {
  const id = ++seq
  const h = (e) => { const x = JSON.parse(e.data); if (x.id === id) { ws.removeEventListener('message', h); res(x.result ?? x.error) } }
  ws.addEventListener('message', h)
  ws.send(JSON.stringify({ id, method, params }))
})
const ev = async (expr, awaitPromise = false) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise })
  return r?.result?.value
}

// 1) 找最后一个表情气泡的 src（页面里现成的 https 地址）
const src = await ev(`
  (() => {
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    const imgs = [...document.querySelectorAll('img')].filter(vis)
      .filter(e => String(e.className || '').includes('Emoji') && /^https?:/.test(e.src))
    return imgs.length ? imgs[imgs.length - 1].src : ''
  })()
`)
if (!src) { console.log(JSON.stringify({ ok: false, error: '没有找到表情气泡' })); ws.close(); process.exit(1) }

// 2) 页面内同源 fetch → dataURL（绕开 403 / referer）
const dataUrl = await ev(`
  fetch(${JSON.stringify(src)})
    .then(r => r.blob())
    .then(b => new Promise((res, rej) => {
      const fr = new FileReader()
      fr.onload = () => res(fr.result)
      fr.onerror = () => rej(new Error('read fail'))
      fr.readAsDataURL(b)
    }))
    .catch(e => 'ERR:' + e.message)
`, true)

if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
  console.log(JSON.stringify({ ok: false, error: String(dataUrl || '取不到').slice(0, 120) }))
  ws.close(); process.exit(1)
}

const m = dataUrl.match(/^data:([^;]+);base64,(.*)$/)
if (!m) { console.log(JSON.stringify({ ok: false, error: 'dataURL 格式不对' })); ws.close(); process.exit(1) }
const mime = m[1]
const ext = mime.includes('png') ? 'png' : mime.includes('gif') ? 'gif' : mime.includes('webp') ? 'webp' : 'jpg'
const buf = Buffer.from(m[2], 'base64')
fs.mkdirSync(OUT_DIR, { recursive: true })
const out = path.join(OUT_DIR, `emoji-orig.${ext}`)
fs.writeFileSync(out, buf)
console.log(JSON.stringify({ ok: true, bytes: buf.length, mime, file: out, src: src.slice(0, 80) }))
ws.close()
