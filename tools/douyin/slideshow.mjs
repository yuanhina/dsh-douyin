#!/usr/bin/env node
/**
 * 把抽好的帧拼成「按时间读得懂」的分镜图版 —— 2026-11-29 他要的
 *
 * 他要的：后台把截图拼成和原视频一样时间的幻灯片，确保我读得懂。
 * 做法：按固定时间间隔挑帧（默认 1 秒一格），每格烧上时间戳，
 *      一版放 4×6＝24 格，按时间顺序排；一版只覆盖固定时长，读起来就是一条时间线。
 *
 * 用法：
 *   node tools\douyin\slideshow.mjs <帧前缀> [--every 0.5] [--fps 30] [--cols 4] [--rows 6] [--width 520]
 * 例：
 *   node tools\douyin\slideshow.mjs _douyin\shots\bigfish --every 0.5 --fps 30
 *
 * 产物：<前缀>-slide01.jpg、<前缀>-slide02.jpg …
 * 说明：帧前缀来自 grab-video（下载抽帧）或 attach-frames（MSE 抓帧）；有 <前缀>.times.json 就按真实秒数烧时间戳。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { report } from '../workstate.mjs'

const WS = path.dirname(HOME)
const PY = path.join(WS, 'tools', 'vw', '.venv', 'Scripts', 'python.exe')

// 把「我现在在干什么」写到 work.json，他打开 /work 就能看见（2026-11-29 提出的）
function writeStatus(payload) { try { report(payload.step || '干活', payload.note || '') } catch { /* ignore */ } }


const argv = process.argv.slice(2)
const PREFIX = argv[0]
if (!PREFIX) {
  console.log(JSON.stringify({ ok: false, error: '需要帧前缀（grab-video / attach-frames 的输出前缀）' }))
  process.exit(1)
}
const flag = (name, dflt) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt
}
const EVERY = Number(flag('--every', '1'))
const FPS = Number(flag('--fps', '30'))
const COLS = Number(flag('--cols', '4'))
const ROWS = Number(flag('--rows', '6'))
const WIDTH = Number(flag('--width', '520'))
const AUDIO = flag('--audio', '')   // 给了 wav 就把声音体检写到每格上
// 拼完默认就删原帧和下载的音视频（他 2026-11-29 定的：能看懂幻灯片就行，原件不用留）
// 要留原件才加 --keep
const CLEAN = !argv.includes('--keep')

const abs = path.isAbsolute(PREFIX) ? PREFIX : path.join(WS, PREFIX)
const dir = path.dirname(abs)
const base = path.basename(abs)

// 帧不是按固定 fps 抽的时候（比如 attach-frames 按时间点 seek 抓的），
// 旁边会有 <前缀>.times.json：{ times: [0.0, 15.0, 30.0, ...] }，按它烧时间戳，别用 帧序/fps 硬推。
// 注意：必须写在 abs 之后——写在前面会 ReferenceError，被 catch 吞掉就变成「没有时间表」。
const TIMES = (() => {
  try { const j = JSON.parse(fs.readFileSync(abs + '.times.json', 'utf8')); return Array.isArray(j.times) ? j.times : null } catch { return null }
})()

// 找这一组的帧：<base>-<数字>.jpg
const frames = fs.readdirSync(dir)
  .filter((n) => new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)\\.jpg$`).test(n))
  .map((n) => ({ n, i: Number(n.match(/-(\d+)\.jpg$/)[1]) }))
  .sort((a, b) => a.i - b.i)

if (!frames.length) {
  console.log(JSON.stringify({ ok: false, error: `没找到帧：${abs}-<数字>.jpg` }))
  process.exit(1)
}

// 按时间间隔挑帧（帧 i 对应的秒数 = i / FPS）
const step = Math.max(1, Math.round(EVERY * FPS))
// 有 times.json 时不能按「帧序 % step」挑——那种帧是按时间点抓的，间隔跟 FPS 无关。
// 改成按时间挑：每跨过 EVERY 秒取最近的一帧。
const picked = TIMES
  ? (() => {
      const out = []
      let nextT = 0
      for (const f of frames) {
        const t = TIMES[f.i - 1]
        if (t == null) continue
        if (t + 1e-6 >= nextT) { out.push(f); nextT = t + EVERY }
      }
      return out
    })()
  : frames.filter((f, idx) => idx % step === 0)
const perSheet = COLS * ROWS

// 声音体检：给了 --audio 就跑 audio-scan.py，把每格的音量/音高注记出来
let audioRows = []
let audioSummary = null
if (AUDIO) {
  const scanOut = path.join(HOME, 'tmp', `${base}-audio-scan.json`)   
  // 走 job 文件：中文路径进 argv 会被 python 按 ANSI 解成乱码
  const jobFile = path.join(process.env.TEMP || '.', 'dsh-audioscan-job.json')
  fs.writeFileSync(jobFile, JSON.stringify({ wav: path.resolve(AUDIO), out: scanOut, window: 0.5 }), 'utf8')
  execFileSync(PY, [path.join(WS, 'tools', 'media', 'audio-scan.py'), '--job', jobFile], { encoding: 'utf8', timeout: 600000 })
  const j = JSON.parse(fs.readFileSync(scanOut, 'utf8'))
  audioRows = j.windows || []
  audioSummary = j.summary || null
}
const audioNote = (tSec) => {
  if (!audioRows.length) return ''
  let best = null
  for (const r of audioRows) {
    if (best === null || Math.abs(r.t - tSec) < Math.abs(best.t - tSec)) best = r
  }
  if (!best) return ''
  const loud = best.db >= -12 ? '响' : best.db >= -22 ? '中' : best.db >= -45 ? '轻' : '静'
  const pitch = best.voiced ? ` ${Math.round(best.f0)}Hz` : ''
  return `${loud} ${Math.round(best.db)}dB${pitch}`
}
const sheets = []
for (let s = 0; s < picked.length; s += perSheet) {
  const chunk = picked.slice(s, s + perSheet)
  const listFile = path.join(dir, `${base}-slide${String(s / perSheet + 1).padStart(2, '0')}-list.json`)
  const idxName = `${base}-slide${String(s / perSheet + 1).padStart(2, '0')}.jpg`
  const outFile = path.join(HOME, 'tmp', idxName)   // 同上：先工作区
  // 图版落到 DOUYIN_SLIDE_HOME（默认 数据目录/slides）。
  // 帧可以散在数据目录的 shots 里，但成品图版单独放，方便翻。
  const SLIDE_HOME = process.env.DOUYIN_SLIDE_HOME || path.join(HOME, 'slides')
  let slideDir = SLIDE_HOME
  try { fs.mkdirSync(slideDir, { recursive: true }) } catch { slideDir = dir }
  const finalFile = path.join(slideDir, idxName)
  fs.writeFileSync(listFile, JSON.stringify({
    cells: chunk.map((f) => {
      const tSec = (TIMES && TIMES[f.i - 1] != null) ? Number(TIMES[f.i - 1]) : Number(((f.i - 1) / FPS).toFixed(2))
      return { file: path.join(dir, f.n), t: tSec, note: audioNote(tSec) }
    }),
    cols: COLS,
    rows: ROWS,
    width: WIDTH,
    out: outFile,
    final: finalFile,
  }), 'utf8')
  sheets.push(listFile)
}

const py = `
# -*- coding: utf-8 -*-
import io, json, os, sys
from PIL import Image, ImageDraw, ImageFont

FONT = r"C:\\Windows\\Fonts\\msyh.ttc"
if not os.path.exists(FONT):
    FONT = r"C:\\Windows\\Fonts\\simhei.ttf"

made = []
for list_file in json.loads(os.environ['SHEETS']):
    cfg = json.load(io.open(list_file, encoding='utf-8'))
    cols, rows, w = cfg['cols'], cfg['rows'], cfg['width']
    cells = cfg['cells']
    # 先量一格多高（按第一张的比例）
    first = Image.open(cells[0]['file'])
    h = int(w * first.height / first.width)
    label_h = 34
    cell_h = h + label_h
    canvas = Image.new('RGB', (cols * w, rows * cell_h), (18, 20, 26))
    draw = ImageDraw.Draw(canvas)
    try:
        font = ImageFont.truetype(FONT, 24)
    except Exception:
        font = ImageFont.load_default()
    for idx, c in enumerate(cells):
        r, col = divmod(idx, cols)
        x, y = col * w, r * cell_h
        im = Image.open(c['file']).convert('RGB')
        im = im.resize((w, h))
        canvas.paste(im, (x, y + label_h))
        lab = f"{c['t']:.2f}s"
        if c.get('note'):
            lab += f"   {c['note']}"
        draw.text((x + 8, y + 6), lab, fill=(235, 238, 244), font=font)
    canvas.save(cfg['out'], quality=88)
    made.append(cfg['out'])
print(json.dumps({'ok': True, 'sheets': made}, ensure_ascii=False))
`

const scriptPath = path.join(dir, `${base}-slideshow-tmp.py`)
fs.writeFileSync(scriptPath, py, 'utf8')
writeStatus({ step: '拼时间线图版', frames: frames.length, elapsed: 0, note: `每 ${EVERY} 秒一格` })
const out = execFileSync(PY, [scriptPath], {
  encoding: 'utf8',
  env: { ...process.env, SHEETS: JSON.stringify(sheets) },
  timeout: 600000,
})
const parsed = JSON.parse(out.trim().split('\n').pop())
// python 只能写工作区，拼图搬回目标目录
const finalSheets = []
for (const listFile of sheets) {
  try {
    const cfg = JSON.parse(fs.readFileSync(listFile, 'utf8'))
    if (fs.existsSync(cfg.out)) {
      fs.copyFileSync(cfg.out, cfg.final)
      fs.unlinkSync(cfg.out)
      finalSheets.push(cfg.final)
    }
  } catch { /* ignore */ }
}
if (finalSheets.length) parsed.sheets = finalSheets
for (const l of sheets) { try { fs.unlinkSync(l) } catch { /* ignore */ } }
try { fs.unlinkSync(scriptPath) } catch { /* ignore */ }

// 拼完就清：帧、下载的音视频、体检 json 都删，只留幻灯片和转写
let cleaned = null
if (CLEAN) {
  const removed = { frames: 0, media: 0 }
  for (const f of frames) {
    try { fs.unlinkSync(path.join(dir, f.n)); removed.frames += 1 } catch { /* ignore */ }
  }
  if (AUDIO) {
    const cands = [AUDIO, AUDIO.replace(/\.wav$/i, '.mp4'), AUDIO.replace(/\.wav$/i, '-scan.json'), path.join(dir, `${base}-audio-scan.json`)]
    for (const c of new Set(cands)) {
      try { if (c && fs.existsSync(c)) { fs.unlinkSync(c); removed.media += 1 } } catch { /* ignore */ }
    }
  }
  cleaned = removed
}

writeStatus({ step: '做完了', frames: 0, elapsed: 0, note: '原帧和原片已删' })
console.log(JSON.stringify({
  ok: true,
  frames_total: frames.length,
  picked: picked.length,
  every_sec: EVERY,
  cells_per_sheet: perSheet,
  audio: audioSummary,
  cleaned,
  sheets: parsed.sheets,
}, null, 2))
