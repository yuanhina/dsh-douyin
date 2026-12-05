/**
 * 把 9222 窗口切到「推荐」沉浸流。
 * 抖音默认落在 /jingxuan（精选网格），那页没有 feed-active-video，刷不到东西。
 * 页面刚打开时导航栏还没渲染，所以要等，别一上来就判死。
 * 用法: node open-recommend.mjs [端口]
 */
const PORT = Number(process.argv[2] || 9222)

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin/.test(t.url)) || list.find((t) => t.type === 'page')
if (!page) { console.log(JSON.stringify({ ok: false, error: 'no page' })); process.exit(1) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pend = new Map()
await new Promise((res) => ws.addEventListener('open', res, { once: true }))
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pend.has(m.id)) { const { res } = pend.get(m.id); pend.delete(m.id); res(m.result) }
})
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pend.set(mid, { res }); ws.send(JSON.stringify({ id: mid, method, params })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `JSON.stringify((() => { ${expr} })())`, returnByValue: true })
  if (r.exceptionDetails) return { error: String(r.exceptionDetails.exception?.description || '').slice(0, 200) }
  try { return JSON.parse(r.result.value) } catch { return null }
}

const PROBE = `
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const count = sel => [...document.querySelectorAll(sel)].filter(vis).length
  return { url: location.href, active: count('[data-e2e="feed-active-video"]'), items: count('[data-e2e="feed-item"]') }
`

/* 左侧导航里那个「推荐」，取最靠左的一个，别点到弹层里的同名文字。 */
const NAV_TARGET = `
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const hits = [...document.querySelectorAll('a,div,span')]
    .filter(vis)
    .filter(e => (e.innerText || '').trim() === '推荐')
    .map(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), left: r.x } })
    .filter(p => p.y < 320)
    .sort((a, b) => a.left - b.left)
  return hits[0] || null
`

const click = async (pt) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none', buttons: 0 })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', buttons: 0, clickCount: 1 })
}

const waitTarget = async (timeoutMs) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const pt = await ev(NAV_TARGET)
    if (pt && pt.x) return pt
    await sleep(500)
  }
  return null
}

/* 有些弹层会挡住鼠标事件，这时直接在页面里点元素本身。 */
const clickViaJs = () => ev(`
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const hit = [...document.querySelectorAll('a,div,span')]
    .filter(vis)
    .filter(e => (e.innerText || '').trim() === '推荐')
    .filter(e => e.getBoundingClientRect().y < 320)
    .sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)[0]
  if (!hit) return { clicked: false }
  hit.click()
  const li = hit.closest('a,li,div')
  if (li && li !== hit) li.click()
  return { clicked: true, text: (hit.innerText || '').trim() }
`)

let state = await ev(PROBE)
if (state && state.active > 0) {
  console.log(JSON.stringify({ ok: true, already: true, ...state }))
  ws.close()
  process.exit(0)
}

for (let attempt = 0; attempt < 2; attempt += 1) {
  const pt = await waitTarget(attempt === 0 ? 15000 : 10000)
  if (pt && pt.x) {
    await click(pt)
    await sleep(5000)
    state = await ev(PROBE)
    if (state && state.active > 0) {
      console.log(JSON.stringify({ ok: true, via: 'click', attempt: attempt + 1, click: { x: pt.x, y: pt.y }, ...state }))
      ws.close()
      process.exit(0)
    }
    const viaJs = await clickViaJs()
    if (viaJs && viaJs.clicked) {
      await sleep(5000)
      state = await ev(PROBE)
      if (state && state.active > 0) {
        console.log(JSON.stringify({ ok: true, via: 'js-click', attempt: attempt + 1, ...state }))
        ws.close()
        process.exit(0)
      }
    }
  }
  await send('Page.navigate', { url: 'https://www.douyin.com/?recommend=1' })
  await sleep(7000)
  state = await ev(PROBE)
  if (state && state.active > 0) {
    console.log(JSON.stringify({ ok: true, via: 'navigate', attempt: attempt + 1, ...state }))
    ws.close()
    process.exit(0)
  }
}

console.log(JSON.stringify({ ok: false, ...(state || {}) }))
ws.close()
process.exit(0)
