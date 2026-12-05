#!/usr/bin/env node
/**
 * 抖音统一入口 —— 参数只写这一处，插件和人都调它。
 *
 * 为什么要有它：插件层自己拼脚本参数，抄漏过 --include-nontext（图片/表情/视频整类收不到）。
 * 以后所有「怎么调某个脚本」的知识都收在这里，插件只认 verb。
 *
 * 用法：
 *   node tools\douyin\bin.mjs status
 *   node tools\douyin\bin.mjs read [--limit 20]
 *   node tools\douyin\bin.mjs send "<正文>" [--to 昵称] [--why 原因]
 *   node tools\douyin\bin.mjs media [--kind image|emoji] [--prefix 名字]
 *   node tools\douyin\bin.mjs file <文件路径> [--to 昵称] [--why 原因]
 *   node tools\douyin\bin.mjs slideshow <视频路径或链接>
 *   node tools\douyin\bin.mjs voice "<要说的话>" [--rate -25%] [--instructions "..."] [--cover 标题|图片路径] [--sub 副标题] [--to 昵称] [--why 原因] [--dry]
 *   node tools\douyin\bin.mjs comment "<评论正文>"
 *   node tools\douyin\bin.mjs feed [--limit 10]
 *   node tools\douyin\bin.mjs publish <视频路径> [--caption 文案]
 *   node tools\douyin\bin.mjs at "<正文>" [--to 昵称]
 *
 * 统一输出：最后一行 JSON {ok, ...}
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WS = path.dirname(path.dirname(HERE))          // tools/douyin → 工作区根
const PORT = process.env.DOUYIN_PORT || '9222'
const HOME = path.join(WS, '_douyin')
const TMP = path.join(WS, '_老D', 'tmp')
const PY = path.join(HERE, '.venv', 'Scripts', 'python.exe')
const FFMPEG = process.env.FFMPEG_PATH || path.join(os.homedir(), '.dsh', 'ffmpeg', 'ffmpeg.exe')
// 语音合成服务地址：需要本地 TTS 桥（没配就别用 voice）
const TTS_URL = process.env.TTS_URL || 'http://127.0.0.1:48623/tts'

const argv = process.argv.slice(2)
const verb = argv[0] || ''
const rest = argv.slice(1)

const flag = (name, fallback = '') => {
  const i = rest.indexOf('--' + name)
  return i >= 0 && rest[i + 1] !== undefined ? rest[i + 1] : fallback
}
const has = (name) => rest.includes('--' + name)
const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1]?.startsWith('--')))

const out = (obj) => { console.log(JSON.stringify(obj)); process.exit(obj.ok ? 0 : 1) }

function run(cmd, args, { timeout = 120000, cwd = WS } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let so = ''
    let se = ''
    const timer = setTimeout(() => { try { child.kill() } catch { /* 已退 */ } resolve({ ok: false, error: 'timeout', hint: `${path.basename(cmd)} 超时` }) }, timeout)
    child.stdout.on('data', (d) => { so += String(d) })
    child.stderr.on('data', (d) => { se += String(d) })
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: 'spawn-failed', hint: String((e && e.message) || e) }) })
    child.on('close', (code) => {
      clearTimeout(timer)
      const starts = []
      const t = so.trim()
      for (let i = 0; i < t.length; i += 1) if (t[i] === '{') starts.push(i)
      for (let k = starts.length - 1; k >= 0; k -= 1) {
        try {
          const j = JSON.parse(t.slice(starts[k]))
          if (j && typeof j === 'object') return resolve(j)
        } catch { /* 下一个 */ }
      }
      resolve({ ok: code === 0, error: code === 0 ? 'no-result' : 'script-failed', hint: (se || so).slice(0, 300) })
    })
  })
}

async function portOpen(port = PORT) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2500) })
    return r.ok
  } catch { return false }
}

async function ensureWindow() {
  if (await portOpen()) return true
  await run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'start.ps1')], { timeout: 90000 })
  for (let i = 0; i < 40; i += 1) {
    if (await portOpen()) return true
    await new Promise((r) => setTimeout(r, 500))
  }
  return false
}

function touchKeep(minutes = 30) {
  try {
    fs.mkdirSync(HOME, { recursive: true })
    fs.writeFileSync(path.join(HOME, '.keep-until'), String(Date.now() + minutes * 60000), 'utf8')
  } catch { /* 保活失败不致命 */ }
}

// ── verbs ───────────────────────────────────────────────────────────

async function doStatus() {
  const py = fs.existsSync(PY) ? PY : ''
  const cookieFile = path.join(os.homedir(), '.dsh', 'douyin-duty', 'douyin_cookie.txt')
  return {
    ok: true,
    port: PORT,
    portOpen: await portOpen(),
    python: py,
    ffmpeg: fs.existsSync(FFMPEG) ? FFMPEG : '',
    cookie: fs.existsSync(cookieFile),
    scripts: ['dm.mjs', 'im-http.py', 'dm-media.mjs', 'dm-emoji.mjs', 'send-video-dm.mjs', 'slideshow.mjs'].filter((f) => fs.existsSync(path.join(HERE, f)))
  }
}

async function doRead() {
  const limit = Math.max(1, Math.min(60, Number(flag('limit', '20')) || 20))
  const py = fs.existsSync(PY) ? PY : 'python'
  const r = await run(py, ['-X', 'utf8', path.join(HERE, 'im-http.py'), '--read', '--limit', String(limit), '--include-nontext'], { timeout: 60000 })
  if (r.ok === false && r.error) return r
  const convs = (r.conversations || []).map((c) => ({
    uid: String(c.peer_uid || ''),
    messageCount: c.message_count || (c.messages || []).length,
    messages: (c.messages || []).map((m) => ({
      from: m.from === 'me' ? 'me' : 'them',
      kind: m.kind && m.kind !== 'unsupported' ? m.kind : 'media',
      text: (m.text && String(m.text).trim()) ? String(m.text) : '[图片/表情/卡片·需要我去取]',
      at: m.at || ''
    }))
  }))
  touchKeep()
  return { ok: true, myUid: r.my_uid || '', conversations: convs }
}

async function doSend() {
  const text = String(positional[0] || '').trim()
  const to = String(flag('to', '')).trim()
  const why = String(flag('why', '')).trim()
  if (!text) return { ok: false, error: 'empty-text', hint: '要发的内容是空的' }
  if (!to) return { ok: false, error: 'no-recipient', hint: '要给 --to 昵称' }
  if (!why) return { ok: false, error: 'no-reason', hint: '要给 --why 原因（通道守卫会记账）' }
  if (!await ensureWindow()) return { ok: false, error: 'port-unavailable', hint: '窗口没起来' }
  touchKeep()
  const r = await run(process.execPath, [path.join(HERE, 'dm.mjs'), text, to, PORT, '--why', why], { timeout: 200000 })
  touchKeep()
  return r
}

async function doMedia() {
  const kind = String(flag('kind', 'image'))
  const script = kind === 'emoji' ? 'dm-emoji.mjs' : 'dm-media.mjs'
  if (!await ensureWindow()) return { ok: false, error: 'port-unavailable', hint: '窗口没起来' }
  touchKeep()
  const args = kind === 'emoji' ? [] : [String(flag('to', '')), PORT, String(flag('prefix', 'dm-media'))]
  const r = await run(process.execPath, [path.join(HERE, script), ...args], { timeout: 200000 })
  touchKeep()
  return r
}

async function doFile() {
  const file = String(positional[0] || '').trim()
  const to = String(flag('to', '')).trim()
  const why = String(flag('why', '')).trim()
  if (!file || !fs.existsSync(file)) return { ok: false, error: 'no-file', hint: '文件不存在：' + file }
  if (!to) return { ok: false, error: 'no-recipient', hint: '要给 --to 昵称' }
  if (!why) return { ok: false, error: 'no-reason', hint: '要给 --why 原因' }
  if (!await ensureWindow()) return { ok: false, error: 'port-unavailable', hint: '窗口没起来' }
  touchKeep()
  const r = await run(process.execPath, [path.join(HERE, 'send-video-dm.mjs'), file, PORT, to, '--why', why], { timeout: 240000 })
  touchKeep()
  return r
}

async function doSlideshow() {
  const src = String(positional[0] || '').trim()
  if (!src) return { ok: false, error: 'no-source', hint: '要给视频路径或链接' }
  const grab = await run(process.execPath, [path.join(HERE, 'grab-video.mjs'), src], { timeout: 600000 })
  if (!grab.ok) return { ok: false, error: 'grab-failed', hint: grab.hint || '', grab }
  const dir = grab.dir || grab.framesDir || ''
  const slide = await run(process.execPath, [path.join(HERE, 'slideshow.mjs'), dir], { timeout: 600000 })
  return { ok: Boolean(slide.ok), grab, slideshow: slide }
}

async function doVoice() {
  const text = String(positional[0] || '').trim()
  const rate = String(flag('rate', '-25%'))
  const instructions = String(flag('instructions', '语气温和、平稳、放慢一点，像夜里轻声说话；不要上扬，句尾收干净，不要笑。'))
  const coverArg = String(flag('cover', '晚安'))
  const sub = String(flag('sub', '明天见'))
  const to = String(flag('to', '')).trim()
  const why = String(flag('why', '')).trim() || '用户要求发语音'
  const dry = has('dry')
  if (!text) return { ok: false, error: 'empty-text', hint: '要说的话是空的' }

  fs.mkdirSync(TMP, { recursive: true })
  const mp3 = path.join(TMP, 'voice-' + Date.now() + '.mp3')
  const mp4 = mp3.replace(/\.mp3$/, '.mp4')
  const png = mp3.replace(/\.mp3$/, '.png')

  // 1) TTS
  const tts = await fetch(TTS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, rate, instructions }),
    signal: AbortSignal.timeout(120000)
  }).catch((e) => ({ ok: false, error: String(e) }))
  if (!tts.ok) {
    let hint = ''
    try { hint = JSON.stringify(await tts.json()) } catch { /* 忽略 */ }
    return { ok: false, error: 'tts-failed', hint, note: 'TTS 桥没开或语气被拒（压太低会撞音高门槛）' }
  }
  fs.writeFileSync(mp3, Buffer.from(await tts.arrayBuffer()))

  // 2) 封面：给的是图片就直接用，否则用 make-cover.py 生成
  let coverOk = false
  if (fs.existsSync(coverArg)) {
    fs.copyFileSync(coverArg, png)
    coverOk = true
  } else {
    const py = fs.existsSync(PY) ? PY : 'python'
    const r = await run(py, [path.join(WS, 'tools', 'media', 'make-cover.py'), png, coverArg, sub, '小鱼'], { timeout: 60000 })
    coverOk = fs.existsSync(png)
    if (!coverOk) return { ok: false, error: 'cover-failed', hint: 'make-cover.py 跑不起来（缺 Pillow？）：' + (r.hint || '') }
  }

  // 3) 合成 mp4
  const ff = await run(FFMPEG, ['-y', '-loop', '1', '-i', png, '-i', mp3, '-shortest', '-c:v', 'libx264', '-tune', 'stillimage', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', mp4], { timeout: 180000 })
  if (!fs.existsSync(mp4)) return { ok: false, error: 'compose-failed', hint: ff.hint || '' }
  if (dry) return { ok: true, dry: true, mp3, mp4, png, size: fs.statSync(mp4).size }

  // 4) 发出去
  return doFileWith(mp4, to, why)
}

async function doFileWith(file, to, why) {
  if (!to) return { ok: false, error: 'no-recipient', hint: '要给 --to 昵称', file }
  if (!await ensureWindow()) return { ok: false, error: 'port-unavailable', hint: '窗口没起来' }
  touchKeep()
  const r = await run(process.execPath, [path.join(HERE, 'send-video-dm.mjs'), file, PORT, to, '--why', why], { timeout: 240000 })
  touchKeep()
  return r
}

async function doComment() {
  const text = String(positional[0] || '').trim()
  if (!text) return { ok: false, error: 'empty-text', hint: '评论正文为空' }
  if (!await ensureWindow()) return { ok: false, error: 'port-unavailable', hint: '窗口没起来' }
  const r = await run(process.execPath, [path.join(HERE, 'comment-on-modal.mjs'), text], { timeout: 180000 })
  return { ...r, note: '首次会被抖音安全验证拦住，需要人手动过一次' }
}

async function doFeed() {
  const n = String(flag('limit', '10'))
  if (!await ensureWindow()) return { ok: false, error: 'port-unavailable', hint: '窗口没起来' }
  return run(process.execPath, [path.join(HERE, 'feed-scan.mjs'), n, PORT], { timeout: 240000 })
}

async function doPublish() {
  const file = String(positional[0] || '').trim()
  const caption = String(flag('caption', '')).trim()
  if (!file || !fs.existsSync(file)) return { ok: false, error: 'no-file', hint: '视频不存在：' + file }
  if (!await ensureWindow()) return { ok: false, error: 'port-unavailable', hint: '窗口没起来' }
  return run(process.execPath, [path.join(HERE, 'publish-video.mjs'), file, ...(caption ? [caption] : [])], { timeout: 600000 })
}

async function doAt() {
  const text = String(positional[0] || '').trim()
  const to = String(flag('to', '')).trim()
  if (!await ensureWindow()) return { ok: false, error: 'port-unavailable', hint: '窗口没起来' }
  return run(process.execPath, [path.join(HERE, 'at-and-publish.mjs'), ...(to ? [to] : []), ...(text ? [text] : [])], { timeout: 600000 })
}

try {
  let r
  if (verb === 'status') r = await doStatus()
  else if (verb === 'read') r = await doRead()
  else if (verb === 'send') r = await doSend()
  else if (verb === 'media') r = await doMedia()
  else if (verb === 'file') r = await doFile()
  else if (verb === 'slideshow') r = await doSlideshow()
  else if (verb === 'voice') r = await doVoice()
  else if (verb === 'comment') r = await doComment()
  else if (verb === 'feed') r = await doFeed()
  else if (verb === 'publish') r = await doPublish()
  else if (verb === 'at') r = await doAt()
  else r = { ok: false, error: 'unknown-verb', hint: '可用：status/read/send/media/file/slideshow/voice/comment/feed/publish/at' }
  out(r)
} catch (e) {
  out({ ok: false, error: 'bin-failed', hint: String((e && e.message) || e) })
}
