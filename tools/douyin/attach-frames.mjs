#!/usr/bin/env node
// 连到一个已经存在的标签（前台可见），不新开。用来在可见页面上抓帧。
// 用法: node attach-frames.mjs <targetId> <输出前缀> <张数> [端口] [--times 28.8,29.2,29.6]
//   --times 指定时刻（关键段密拍：0.2~0.5 秒一帧），其余情况按张数均匀抓
import { WS } from './paths.mjs'
import fs from 'node:fs'
import path from 'node:path'

const WS_ROOT = `${WS}`
const TARGET = process.argv[2]
const PREFIX_IN = process.argv[3] || '_douyin\\shots\\frames'
const N = Number(process.argv[4] || 12)
const PORT = Number(process.argv[5] || 9222)
const PREFIX = path.isAbsolute(PREFIX_IN) ? PREFIX_IN : path.join(WS_ROOT, PREFIX_IN)
fs.mkdirSync(path.dirname(PREFIX), { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const t = list.find((x) => x.id === TARGET) || list.find((x) => x.type === 'page' && /douyin\.com\/video/.test(x.url))
if (!t) { console.log(JSON.stringify({ ok: false, error: '找不到那个标签' })); process.exit(1) }

const ws = new WebSocket(t.webSocketDebuggerUrl)
let id = 0
const pend = new Map()
const send = (m, p = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })) })
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id) } })
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r && r.exceptionDetails) return { error: JSON.stringify(r.exceptionDetails).slice(0, 200) }
  return r && r.result ? r.result.value : null
}

await send('Runtime.enable')
let st = null
for (let i = 0; i < 40; i += 1) {
  st = await ev(`(() => { const v = document.querySelector('video'); return v ? { rs: v.readyState, dur: v.duration, src: (v.currentSrc||'').slice(0,40) } : null })()`)
  if (st && st.rs >= 2 && st.dur > 0.5) break
  await sleep(500)
}
console.log('状态', JSON.stringify(st))
if (!st || !(st.dur > 0.5)) { console.log(JSON.stringify({ ok: false, error: '视频还是没起来', st })); process.exit(2) }

await ev(`(() => { const v = document.querySelector('video'); v.muted = true; try { v.play() } catch (e) {}; return true })()`)
await sleep(1200)
const dur = st.dur
// 2026-12-04：支持 --times 指定时刻（关键段密拍用），不给就是均匀抓。
const ti = process.argv.indexOf('--times')
const times = ti > 0 && process.argv[ti + 1]
  ? process.argv[ti + 1].split(',').map((x) => Number(x)).filter((x) => Number.isFinite(x) && x >= 0).map((x) => Math.min(dur - 0.2, x))
  : Array.from({ length: N }, (_, i) => Math.min(dur - 0.2, (dur * (i + 0.5)) / N))
const got = []
const timesArr = []
for (let i = 0; i < times.length; i += 1) {
  const tt = times[i]
  const dataUrl = await ev(`(async () => {
    const v = document.querySelector('video');
    await new Promise((resolve) => { let d = false; const ok = () => { if (!d) { d = true; resolve() } }; v.addEventListener('seeked', ok, { once: true }); v.currentTime = ${tt.toFixed(3)}; setTimeout(ok, 3500); });
    await new Promise(r => setTimeout(r, 250));
    const w = Math.min(1000, v.videoWidth || 720);
    const h = Math.round(w * (v.videoHeight || 1280) / (v.videoWidth || 720));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(v, 0, 0, w, h);
    try { return c.toDataURL('image/jpeg', 0.85) } catch (e) { return 'ERR:' + e.message }
  })()`)
  if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image')) {
    const f = `${PREFIX}-${String(i + 1).padStart(4, '0')}.jpg`
    fs.writeFileSync(f, Buffer.from(dataUrl.split(',')[1], 'base64'))
    timesArr.push(Math.round(tt * 100) / 100)
    got.push({ t: Math.round(tt * 10) / 10, f: path.basename(f) })
  } else got.push({ t: Math.round(tt * 10) / 10, err: String(dataUrl).slice(0, 60) })
}
fs.writeFileSync(`${PREFIX}.times.json`, JSON.stringify({ times: timesArr }), 'utf8')
console.log(JSON.stringify({ ok: true, dur: Math.round(dur * 10) / 10, got }, null, 1))
try { ws.close() } catch {}
