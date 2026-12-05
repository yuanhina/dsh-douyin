/**
 * share-card —— 把一条抖音视频**当卡片**分享给指定好友（2026-12-02 重做）
 *
 * 为什么要有它：插件的 `douyin_share_card` 随插件卸载没了，之后只能发文字链接，
 * 他明确说「推我要直接推视频卡片，你发链接是什么鬼」。
 *
 * 实测的界面流程（2026-12-02）：
 *   1. 打开视频页
 *   2. **鼠标悬停**右下角分享图标（`[data-e2e="video-share-icon-container"]`）
 *      —— 直接点击是「复制链接」，不会开面板，必须悬停
 *   3. 面板里出现「分享给朋友」+ 好友列表（带「分享」小按钮）
 *   4. 点好友那一行的「分享」 → 出现「已发送」
 *
 * 用法：
 *   node tools\douyin\share-card.mjs <视频链接或ID> [昵称=示例用户] [端口=9222]
 */
import { ensureEdge } from './ensure-edge.mjs'

const ARG = process.argv[2]
const NICK = process.argv[3] || process.env.DOUYIN_NICK || ''
const PORT = Number(process.argv[4] || 9222)

if (!ARG) { console.log(JSON.stringify({ ok: false, error: '用法：share-card.mjs <链接或ID> [昵称] [端口]' })); process.exit(1) }
const url = /^https?:/.test(ARG) ? ARG : `https://www.douyin.com/video/${ARG}`

await ensureEdge(PORT)

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin/.test(t.url || ''))
if (!page) { console.log(JSON.stringify({ ok: false, error: '没有抖音页面' })); process.exit(1) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let id = 0
const send = (m, p = {}) => new Promise((res) => {
  const mid = ++id
  const h = (e) => { const x = JSON.parse(e.data); if (x.id === mid) { ws.removeEventListener('message', h); res(x.result ?? x.error) } }
  ws.addEventListener('message', h)
  ws.send(JSON.stringify({ id: mid, method: m, params: p }))
})
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `JSON.stringify((() => { ${expr} })())`, returnByValue: true })
  try { return JSON.parse(r.result.value) } catch { return null }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await send('Page.enable')
await send('Page.navigate', { url })
await sleep(6000)

// 1) 找分享图标位置
const pos = await ev(`
  const e = document.querySelector('[data-e2e="video-share-icon-container"]')
  if (!e) return null
  const b = e.getBoundingClientRect()
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }
`)
if (!pos) { console.log(JSON.stringify({ ok: false, error: '找不到分享图标（页面没加载好？）' })); ws.close(); process.exit(1) }

// 2) 悬停三次让它开面板（直接点击只会复制链接）
for (let i = 0; i < 3; i += 1) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y })
  await sleep(500)
}
await sleep(1200)

// 3) 面板里找该好友那一行，点它的「分享」
const hit = await ev(`
  const nick = ${JSON.stringify(NICK)}
  const vis = (e) => { const b = e.getBoundingClientRect(); return b.width > 10 && b.height > 10 }
  const rows = [...document.querySelectorAll('div')].filter((e) => vis(e) && (e.innerText || '').includes(nick) && (e.innerText || '').includes('分享'))
  if (!rows.length) return { found: false }
  // 取最内层那一行（文本最短的）
  rows.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)
  const row = rows[0]
  const btn = [...row.querySelectorAll('div,button,span')].filter((e) => (e.innerText || '').trim() === '分享').pop()
  const target = btn || row
  target.click()
  return { found: true, rowText: (row.innerText || '').replace(/\\n/g, ' | ').slice(0, 60), clicked: String(target.className).slice(0, 40) }
`)

await sleep(2500)
const after = await ev(`
  const t = document.body.innerText || ''
  const marks = ['已发送', '发送成功', '分享成功', '已分享']
  return { toast: marks.filter((m) => t.includes(m)), panelStillOpen: t.includes('分享给朋友') }
`)

console.log(JSON.stringify({ ok: Boolean(hit && hit.found), nick: NICK, url, hit, after }, null, 1))
ws.close()
