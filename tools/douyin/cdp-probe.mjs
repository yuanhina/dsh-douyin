/**
 * cdp-probe —— 探一下 9222 调试口：有哪些页面能连、当前页面是谁
 */
﻿const port = process.argv[2] || '9222'
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin/.test(t.url)) || list.find((t) => t.type === 'page')
if (!page) { console.log(JSON.stringify({ ok: false, error: 'no page' })); process.exit(1) }
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pend = new Map()
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', () => rej(new Error('ws fail')), { once: true }) })
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result) } })
const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pend.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })) })
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.value }
const info = await ev(`(() => {
  const txt = document.body ? document.body.innerText : '';
  return { url: location.href, logged: !/登录|扫码登录/.test(txt.slice(0, 2000)), head: txt.slice(0, 120), cookies: document.cookie.split(';').length };
})()`)
console.log(JSON.stringify({ ok: true, page: page.url, info }))
ws.close()
