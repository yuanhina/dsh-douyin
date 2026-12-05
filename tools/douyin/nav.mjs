/**
 * nav —— 在调试 Edge 里导航到指定地址（node nav.mjs <url> [端口]）
 */
﻿const url = process.argv[2]
const port = process.argv[3] || '9222'
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin/.test(t.url)) || list.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pend = new Map()
await new Promise((res) => ws.addEventListener('open', res, { once: true }))
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { res } = pend.get(m.id); pend.delete(m.id); res(m.result) } })
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pend.set(mid, { res }); ws.send(JSON.stringify({ id: mid, method, params })) })
await send('Page.enable')
await send('Page.navigate', { url })
await new Promise((r) => setTimeout(r, 8000))
const t = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true })
console.log(JSON.stringify({ ok: true, title: t.result?.value }))
ws.close()
