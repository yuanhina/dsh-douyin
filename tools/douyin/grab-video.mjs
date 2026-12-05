#!/usr/bin/env node
/**
 * 一条命令拿全一个抖音视频的「我能读懂的东西」—— 2026-11-29 修 bug 后重写
 *
 * 背景（他指出的 bug）：以前 watch.mjs 要在他的窗口里开标签、截屏，
 * 看起来就是「在两个标签之间来回切换」。而且后台标签不解码，截出来常常是黑帧。
 *
 * 现在改成：后台开一个标签只为拿视频地址（不抢焦点） → Node 直接下载 mp4 →
 * ffmpeg 在本地按 30 帧/秒抽帧 + 抽音频。全程不截屏、不切他的标签。
 *
 * 用法：
 *   node tools\douyin\grab-video.mjs <视频链接> <帧前缀> [端口] [--fps 30] [--asr]
 * 例：
 *   node tools\douyin\grab-video.mjs https://www.douyin.com/video/xxx "C:\...\截图\jingliang" 9222 --asr
 *
 * 产物：
 *   <帧前缀>-0001.jpg …   全分辨率原帧
 *   <帧前缀>.wav          16k 单声道音频
 *   <帧前缀>.mp4          原片（slideshow 默认会删）
 *   加 --asr：转写写到「转写」夹子
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { openBackgroundTab, closeTab } from './tab.mjs'
import { report } from '../workstate.mjs'

const WS = path.dirname(HOME)
const FFMPEG = '' + FFMPEG + ''
const PY = path.join(WS, 'tools', 'vw', '.venv', 'Scripts', 'python.exe')

const argv = process.argv.slice(2)
const URL_ARG = argv[0]
const PREFIX_IN = argv[1]
if (!URL_ARG || !PREFIX_IN) {
  console.log(JSON.stringify({ ok: false, error: '用法: grab-video.mjs <链接> <帧前缀> [端口] [--fps 30] [--asr]' }))
  process.exit(1)
}
const flag = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const PORT = /^\d+$/.test(argv[2] || '') ? Number(argv[2]) : 9222
const FPS = Number(flag('--fps', '30'))
const WANT_ASR = argv.includes('--asr')

const PREFIX = path.isAbsolute(PREFIX_IN) ? PREFIX_IN : path.join(WS, PREFIX_IN)
const dir = path.dirname(PREFIX)
const base = path.basename(PREFIX)
fs.mkdirSync(dir, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 把「我现在在干什么」写到 work.json，他打开 /work 就能看见（2026-11-29 提出的）
function writeStatus(payload) { try { report(payload.step || '干活', payload.note || '') } catch { /* ignore */ } }


const t0 = Date.now()
const tick = () => Math.round((Date.now() - t0) / 10) / 100
writeStatus({ step: '开后台标签，取视频地址', frames: 0, elapsed: tick(), note: '不抢你的窗口' })
// 1) 后台标签，只为拿地址
const tab = await openBackgroundTab(PORT, URL_ARG)
const ws = new WebSocket(tab.wsUrl)
let id = 0
const pend = new Map()
const send = (m, p = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })) })
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id) } })
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) return null
  return r.result ? r.result.value : null
}

let src = ''
for (let i = 0; i < 40 && !src; i += 1) {
  await sleep(500)
  src = await ev(`(() => { const v = document.querySelector('video'); return v ? (v.currentSrc || v.src || '') : '' })()`) || ''
}
await closeTab(PORT, tab.targetId)
try { ws.close() } catch { /* ignore */ }
if (!src) { console.log(JSON.stringify({ ok: false, error: '没拿到视频地址（要登录？页面没加载完？）' })); process.exit(1) }
if (src.startsWith('blob:')) {
  // 2026-12-03：有的视频播放器走 MSE，<video> 的 src 是 blob:，直链下载这条路用不了。
  // 退路：node tools\douyin\attach-frames.mjs <targetId> <帧前缀> <张数> ，连前台可见的标签用 canvas 抓帧。
  console.log(JSON.stringify({ ok: false, error: '这条视频是 blob:/MSE 流，下载不了；改用 tools\\douyin\\attach-frames.mjs（前台标签 + canvas 抓帧）' }))
  process.exit(2)
}

writeStatus({ step: '下载视频', frames: 0, elapsed: tick(), note: 'Node 直连，几秒就完' })
// 2) Node 直接下（带 Referer，页面内 fetch 会被 CORS 挡）
const mp4 = `${PREFIX}.mp4`
const resp = await fetch(src, {
  headers: {
    'Referer': 'https://www.douyin.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
  },
})
if (!resp.ok && resp.status !== 206) { console.log(JSON.stringify({ ok: false, error: `下载失败 ${resp.status}` })); process.exit(1) }
fs.writeFileSync(mp4, Buffer.from(await resp.arrayBuffer()))

writeStatus({ step: 'ffmpeg 抽帧 + 抽音频', frames: 0, elapsed: tick(), note: `按 ${FPS} 帧/秒` })
// 3) 本地抽帧 + 抽音频（不截屏，画质就是原片）
execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', mp4, '-vf', `fps=${FPS}`, '-q:v', '3', `${PREFIX}-%04d.jpg`])
const wav = `${PREFIX}.wav`
execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', mp4, '-vn', '-ac', '1', '-ar', '16000', wav])

const frames = fs.readdirSync(dir).filter((n) => new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d{4}\\.jpg$`).test(n)).length
const out = { ok: true, frames, fps: FPS, mp4, wav }

writeStatus({ step: '抽完了，正在写图版数据', frames, elapsed: tick(), note: `共 ${frames} 帧` })
const liveSrc = path.join(dir, `${String(1).padStart(4, '0')}`)
try { const first = fs.readdirSync(dir).find((n) => n.endsWith('.jpg')); if (first) fs.copyFileSync(path.join(dir, first), path.join(HOME, 'tmp', 'live.jpg')) } catch { /* ignore */ }
// 4) 可选转写
if (WANT_ASR) {
  const jsonOut = path.join(HOME, 'tmp', 'asr_out.json')
  const rootIdx = -1
  const txtDir = dir
  const py = `
# -*- coding: utf-8 -*-
import io, json, os
from faster_whisper import WhisperModel
m = WhisperModel(os.environ.get('WHISPER_MODEL', 'small'), device='cpu', compute_type='int8')
segs, info = m.transcribe(r'${wav.replace(/\\/g, '\\\\')}', language='zh', vad_filter=True)
lines = [f'[{s.start:.1f}-{s.end:.1f}] {s.text.strip()}' for s in segs]
res = {'segments': len(lines), 'text': chr(10).join(lines)}
io.open(r'${jsonOut.replace(/\\/g, '\\\\')}', 'w', encoding='utf-8').write(json.dumps(res, ensure_ascii=False))
print('ok')
`
  const pyFile = path.join(HOME, 'tmp', 'gv_asr.py')
  fs.writeFileSync(pyFile, py, 'utf8')
  try {
    execFileSync(PY, [pyFile], { encoding: 'utf8', timeout: 600000 })
    const j = JSON.parse(fs.readFileSync(jsonOut, 'utf8'))
    fs.mkdirSync(txtDir, { recursive: true })
    fs.writeFileSync(path.join(txtDir, `${base}.txt`), j.segments ? j.text : '（没人说话，多半只有音乐/环境声）', 'utf8')
    out.asr_segments = j.segments
  } catch (e) {
    out.asr_error = String(e).slice(0, 160)
  }
}

console.log(JSON.stringify(out, null, 2))
