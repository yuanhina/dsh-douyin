#!/usr/bin/env node
/**
 * 把抖音视频的声音抠下来 —— 2026-11-29 他要求补的
 *
 * 之前 watch.mjs 只截图，视频里的音乐、语气、节奏全丢。他问「你能听到声音吗」，
 * 答：不能。这个脚本补那一步：拿到视频流 → 抽音频 → （可选）转写。
 *
 * 用法：
 *   node tools\douyin\grab-audio.mjs <视频链接> [输出前缀] [端口] [--asr]
 *
 * 产物：
 *   <前缀>.mp4        原始视频（几 MB，看完删）
 *   <前缀>.wav        16k 单声道音频
 *   加 --asr 时：<前缀>.txt 转写文本 + 首行是语音/音乐判断
 */
import { HOME } from './paths.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { openBackgroundTab, closeTab } from './tab.mjs'

const URL_ARG = process.argv[2]
const OUT = process.argv[3] || path.join(HOME, 'shots', 'audio')
const PORT = Number(process.argv[4] || 9222)
const WS = path.dirname(HOME)
const WANT_ASR = process.argv.includes('--asr')
const FFMPEG = '' + FFMPEG + ''
const PY = `${HOME}/tools/vw/.venv/Scripts/python.exe`

if (!URL_ARG) { console.log(JSON.stringify({ ok: false, error: '需要视频链接' })); process.exit(1) }
fs.mkdirSync(path.dirname(OUT), { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const tab = await openBackgroundTab(PORT, URL_ARG)   // 后台标签，不抢他的焦点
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

await sleep(5000)
const info = await ev(`JSON.stringify((() => {
  const v = document.querySelector('video')
  if (!v) return { none: true }
  return { src: v.currentSrc || v.src || '', dur: v.duration }
})())`)
const meta = JSON.parse(info || '{}')
if (!meta.src) { console.log(JSON.stringify({ ok: false, error: '没拿到视频地址（可能需要登录或页面没加载完）' })); ws.close(); process.exit(1) }

// 用 Node 直接下（页面内 fetch 会被 CORS 挡），带上 Referer/UA
const mp4 = `${OUT}.mp4`
const resp = await fetch(meta.src, {
  headers: {
    'Referer': 'https://www.douyin.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
    'Range': 'bytes=0-',
  },
})
ws.close()
await closeTab(PORT, tab.targetId)
if (!resp.ok && resp.status !== 206) {
  console.log(JSON.stringify({ ok: false, error: `下载失败 ${resp.status}` }))
  process.exit(1)
}
const buf = Buffer.from(await resp.arrayBuffer())
fs.writeFileSync(mp4, buf)

const wav = `${OUT}.wav`
execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', mp4, '-vn', '-ac', '1', '-ar', '16000', wav])

const out = { ok: true, duration: meta.dur ? Math.round(meta.dur) : null, mp4, wav, bytes: fs.statSync(wav).size }

if (WANT_ASR) {
  const jsonOut = path.join(HOME, 'tmp', 'asr_out.json')   
  const py = `
# -*- coding: utf-8 -*-
import io, json, os
from faster_whisper import WhisperModel
m = WhisperModel(os.environ.get('WHISPER_MODEL', 'small'), device='cpu', compute_type='int8')
segs, info = m.transcribe(r'${wav.replace(/\\/g, '\\\\')}', language='zh', vad_filter=True)
lines = []
for s in segs:
    lines.append(f'[{s.start:.1f}-{s.end:.1f}] {s.text.strip()}')
res = {
  'no_speech': round(getattr(info, 'no_speech_prob', 0.0), 3),
  'duration': round(getattr(info, 'duration', 0.0), 1),
  'segments': len(lines),
  'text': chr(10).join(lines) if lines else '',
}
# 写成 UTF-8 文件，别走 stdout（Windows 控制台编码会把中文弄成乱码）
io.open(r'${jsonOut.replace(/\\/g, '\\\\')}', 'w', encoding='utf-8').write(json.dumps(res, ensure_ascii=False))
print('ok')
`
  const tmpPy = path.join(path.dirname(OUT), 'asr_tmp.py')
  fs.writeFileSync(tmpPy, py, 'utf8')
  try {
    execFileSync(PY, [tmpPy], { encoding: 'utf8', timeout: 600000 })
    const j = JSON.parse(fs.readFileSync(jsonOut, 'utf8'))
    out.asr = j
    const txtBase = process.env.TEMP ? null : null
    const rootIdx = -1
    const txtDir = path.dirname(OUT)
    try { fs.mkdirSync(txtDir, { recursive: true }) } catch { /* ignore */ }
    fs.writeFileSync(path.join(txtDir, path.basename(OUT) + '.txt'), (j.segments ? j.text : '（没人说话，多半只有音乐/环境声）'), 'utf8')
  } catch (e) {
    out.asr = { error: String(e).slice(0, 200) }
  }
}

console.log(JSON.stringify(out, null, 2))
