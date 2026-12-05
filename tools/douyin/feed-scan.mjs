/**
 * 刷推荐流并逐条抽取：昵称、文案、时长、赞/评/藏/转、作品 ID。
 * 用 data-e2e 选择器（实测有效），只读当前激活的那张卡。
 * 用法: node feed-scan.mjs [条数] [端口]
 */
import { HOME } from './paths.mjs'
import { writeFileSync } from 'node:fs'
import { mkdirSync } from 'node:fs'

const COUNT = Number(process.argv[2] || 5)
const PORT = Number(process.argv[3] || 9222)
const OUT = `${HOME}/scan-out`
try { mkdirSync(OUT, { recursive: true }) } catch {}

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin/.test(t.url))
if (!page) { console.log(JSON.stringify({ ok: false, error: 'no douyin page' })); process.exit(1) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pend = new Map()
await new Promise((res) => ws.addEventListener('open', res, { once: true }))
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { res } = pend.get(m.id); pend.delete(m.id); res(m.result) } })
// 页面切走或崩溃时 CDP 不会回包，没有超时就会卡死整轮刷。
const send = (method, params = {}) => new Promise((res) => {
  const mid = ++id
  const timer = setTimeout(() => { pend.delete(mid); res(null) }, 15000)
  pend.set(mid, { res: (result) => { clearTimeout(timer); res(result) } })
  try { ws.send(JSON.stringify({ id: mid, method, params })) } catch { clearTimeout(timer); pend.delete(mid); res(null) }
})
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `JSON.stringify((() => { ${expr} })())`, returnByValue: true })
  if (!r) return null
  if (r.exceptionDetails) return { error: String(r.exceptionDetails.exception?.description || '').slice(0, 200) }
  try { return JSON.parse(r.result.value) } catch { return null }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const EXTRACT = `
  const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
  const card=[...document.querySelectorAll('[data-e2e="feed-active-video"]')].find(vis);
  if(!card){
    // 直播间走另一套结构：优先识别出来，别当成"没有内容"
    const live=[...document.querySelectorAll('[data-e2e="feed-item"]')].filter(vis).find(n=>/直播中/.test(n.innerText||''));
    if(live){
      const nick=(live.innerText||'').match(/@[^\\s\\n]+/);
      return { live: true, nick: nick? nick[0] : '', desc: '（直播）' + (live.innerText||'').replace(/\\s+/g,' ').slice(0,80) };
    }
    return { none: true };
  }
  const pick=(sel)=>{const e=card.querySelector(sel); return e? (e.innerText||'').trim() : ''};
  const v=card.querySelector('video');
  const link=card.querySelector('a[href*="/video/"]');
  let idFromHref=(link&&link.getAttribute('href')||'').match(/video\\/(\\d+)/);
  if(!idFromHref){
    // 卡片上没有链接，ID 藏在 React props 里：item.id
    const fk=Object.keys(card).find(k=>k.startsWith('__reactFiber$'));
    let fiber=fk? card[fk] : null;
    for(let d=0;fiber&&d<12&&!idFromHref;d++,fiber=fiber.return){
      const p=fiber.memoizedProps;
      if(!p||typeof p!=='object') continue;
      const cand=p.item&&(p.item.id||p.item.awemeId);
      if(cand) idFromHref=['', String(cand)];
    }
  }
  return {
    nick: pick('[data-e2e="feed-video-nickname"]'),
    desc: pick('[data-e2e="video-desc"]').replace(/\\n/g,' ').slice(0,160),
    digg: pick('[data-e2e="video-player-digg"]'),
    comment: pick('[data-e2e="feed-comment-icon"]'),
    collect: pick('[data-e2e="video-player-collect"]'),
    share: pick('[data-e2e="video-player-share"]'),
    duration: v && isFinite(v.duration) ? Math.round(v.duration) : null,
    aweme_id: idFromHref ? idFromHref[1] : '',
    href: link ? link.getAttribute('href') : ''
  };
`

await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
await sleep(500)

// 让人看得见：页面上放一个红点，跟着滚动位置走
const CURSOR_INSTALL = `
  (() => {
    if (window.__dshCursor) return true;
    const dot = document.createElement('div');
    dot.style.cssText = 'position:fixed;left:-100px;top:-100px;width:20px;height:20px;margin:-10px 0 0 -10px;'
      + 'border-radius:50%;background:rgba(255,58,92,.35);border:2px solid #ff3a5c;pointer-events:none;'
      + 'z-index:2147483647;box-shadow:0 0 10px rgba(255,58,92,.7);transition:left .06s linear, top .06s linear;';
    (document.body || document.documentElement).appendChild(dot);
    window.__dshCursor = { move(x, y) { dot.style.left = x + 'px'; dot.style.top = y + 'px' } };
    return true;
  })()
`
await send('Runtime.evaluate', { expression: CURSOR_INSTALL, returnByValue: true })

// 不在推荐流里就先回去（视频页/个人页没有 feed-active-video）
const onFeed = await ev(`Boolean([...document.querySelectorAll('[data-e2e="feed-active-video"]')].find(e=>e.getBoundingClientRect().width>0))`)
if (!onFeed) {
  await send('Page.navigate', { url: 'https://www.douyin.com/' })
  await sleep(6500)
  const pt = await ev(`
    const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
    const hits=[...document.querySelectorAll('span,div,a')].filter(vis)
      .filter(e=>(e.innerText||'').trim()==='推荐')
      .map(e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),left:r.x}})
      .filter(p=>p.y<300).sort((a,b)=>a.left-b.left);
    return hits[0]||null;
  `)
  if (pt && pt.x) {
    await send('Runtime.evaluate', { expression: `window.__dshCursor && window.__dshCursor.move(${Math.round(pt.x)},${Math.round(pt.y)})`, returnByValue: true })
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none', buttons: 0 })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', buttons: 1, clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', buttons: 0, clickCount: 1 })
    await sleep(5000)
  }
}

const rows = []
for (let i = 0; i < COUNT; i++) {
  let info = null
  for (let t = 0; t < 8; t++) {
    info = await ev(EXTRACT)
    if (info && !info.none && info.nick) break
    await sleep(1500)
  }
  if (!info || info.none) { console.log(JSON.stringify({ step: i, none: true })); break }
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })
  writeFileSync(`${OUT}\\scan-${i}.jpg`, Buffer.from(shot.data, 'base64'))
  rows.push({ step: i, ...info })
  console.log(JSON.stringify(rows[rows.length - 1]))
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 450, button: 'none', buttons: 0 })
  await send('Runtime.evaluate', { expression: `window.__dshCursor && window.__dshCursor.move(640,450)`, returnByValue: true })
  await sleep(250)
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 450, deltaX: 0, deltaY: 900 })
  await sleep(3200)
}
console.log(JSON.stringify({ ok: true, n: rows.length }))
ws.close()

