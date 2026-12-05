/**
 * peek —— 截一张当前页面的图看看现场（node peek.mjs [端口] [输出名]）
 */
﻿const port = process.argv[2] || '9222'
const out = process.argv[3] || 'peek.jpg'
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin/.test(t.url)) || list.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pend = new Map()
await new Promise((res) => ws.addEventListener('open', res, { once: true }))
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { res } = pend.get(m.id); pend.delete(m.id); res(m.result) } })
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pend.set(mid, { res }); ws.send(JSON.stringify({ id: mid, method, params })) })
const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 })
const fs = await import('node:fs')
fs.writeFileSync(out, Buffer.from(r.data, 'base64'))
console.log(JSON.stringify({ ok: true, file: out }))
ws.close()
