/**
 * dsh-douyin v1.0.0 —— Host 半边
 *
 * 干什么：
 *   把本机「可见 Edge + CDP」的抖音脚本，收成一个 DSH 插件：
 *   ① 注册一组 douyin_* 工具（状态 / 发私信 / 读私信 / 取图片与表情）
 *   ② 提供设置页要用的接口（/dsh-douyin/*）
 *   ③ 工单只做「对话」这一件事：发私信、读私信、看图片表情。
 *      不主动刷视频、不推荐、不 @ 人、不群发。
 *
 * 设计约束（源 2026-12-05 定）：
 *   - 没有用户指令时，不允许自己去私聊别人；
 *   - v1.0 只保留对话 + 看图/表情，视频相关留到下一版；
 *   - 账号凭据不进插件、不进仓库，登录态只在本机浏览器 profile 里。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-douyin'
// webServer 给设置页接口；tools 用来注册工具。agents 有则用（叫醒会话），没有也能跑。
export const inject = ['webServer', 'tools']
export const optional = ['agents']

// 2026-12-11 PLUGIN_VERSION_SOURCE：版本号原来是硬编码的常量，package.json 改了这里不改，
// 接口就一直报旧版本（这次发 v2.1.0 后接口还是 2.0.4）。改成直接读自己的 package.json。
export const PLUGIN_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

/** 已注册工具名（状态页用来核对工具真的挂上了） */
const REGISTERED = []

const HOME = path.join(os.homedir(), '.dsh', 'douyin')
const CFG_FILE = path.join(HOME, 'config.json')
const OPS_FILE = path.join(HOME, 'ops.jsonl')
const TMP = path.join(HOME, 'tmp')
const INBOX = path.join(HOME, 'inbox.jsonl')

/** 把空闲关窗的时间往后推（和脚本用的是同一个文件） */
function touchKeepAlive(cfg = readConfig()) {
  const minutes = Number(cfg.keepAliveMinutes)
  if (!Number.isFinite(minutes) || minutes <= 0) return false
  try {
    const wsRoot = path.dirname(path.dirname(toolsDir(cfg)))   // tools/douyin → 工作区根
    const file = path.join(wsRoot, '_douyin', '.keep-until')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, String(Date.now() + minutes * 60000), 'utf8')
    return true
  } catch { return false }
}
const INBOUND_STATE = path.join(HOME, 'inbound-state.json')

const PLUGIN_ROOT = path.dirname(fileURLToPath(import.meta.url))

/** 默认设置：找不到 Edge 时留空，由设置页或用户补。 */
const DEFAULTS = {
  version: PLUGIN_VERSION,
  port: 9222,
  edgePath: '',
  toolsDir: '',
  defaultNick: '',
  defaultPeer: '',
  peer: null,        // { uid, nick, lockedAt } —— 锁定的会话对象，uid 和昵称一起存
  allowSend: true,
  autoStartWindow: true,
  keepAliveMinutes: 30,     // 每次发/读之后把窗口保活到多久（0 = 不保活）
  ttsUrl: '',               // 语音合成服务地址（空=不启用 douyin_voice_note）
  inbound: { enabled: true, everyMs: 10000, wakeSession: '', label: '对方' }   // 收件箱：定时抓新私信并叫醒会话；label=他显示成谁
}

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

export function readConfig() {
  const saved = readJson(CFG_FILE, {}) || {}
  const cfg = { ...DEFAULTS, ...saved }
  // peer 单独规整：老配置里可能只有 defaultNick / defaultPeer
  if (!cfg.peer || typeof cfg.peer !== 'object') cfg.peer = null
  return cfg
}

/** 当前锁定的会话对象（uid + 昵称），没有就返回 null。 */
function currentPeer(cfg = readConfig()) {
  // uid 变可选：只填昵称也能锁定（发信只需要昵称；uid 只用来精确过滤读信）
  if (cfg.peer && cfg.peer.nick) return cfg.peer
  return null
}

export function writeConfig(patch = {}) {
  const next = { ...readConfig(), ...patch, version: PLUGIN_VERSION }
  writeJson(CFG_FILE, next)
  return next
}

/** 抖音脚本目录：优先设置里的，其次「插件上一级的 tools/douyin」，最后插件自带的 tools/ */
function toolsDir(cfg = readConfig()) {
  const candidates = [
    cfg.toolsDir,
    path.join(PLUGIN_ROOT, 'tools', 'douyin'),   // 插件自带（发布版默认）
    path.join(path.dirname(PLUGIN_ROOT), 'tools', 'douyin')  // 本地开发时的工作区
  ].filter(Boolean)
  for (const dir of candidates) {
    try { if (fs.existsSync(path.join(dir, 'dm.mjs'))) return dir } catch { /* 继续找 */ }
  }
  return candidates[candidates.length - 1]
}

/** 本机备选的 Edge 路径 */
const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
]

function edgePath(cfg = readConfig()) {
  if (cfg.edgePath && fs.existsSync(cfg.edgePath)) return cfg.edgePath
  for (const p of EDGE_CANDIDATES) { try { if (fs.existsSync(p)) return p } catch { /* 下一个 */ } }
  return ''
}

function logOp(entry) {
  try {
    fs.mkdirSync(HOME, { recursive: true })
    fs.appendFileSync(OPS_FILE, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', 'utf8')
  } catch { /* 记账失败不影响主流程 */ }
}

function recentOps(limit = 10) {
  try {
    const lines = fs.readFileSync(OPS_FILE, 'utf8').split('\n').filter(Boolean).slice(-limit)
    return lines.map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean).reverse()
  } catch { return [] }
}

/** 从脚本输出里取出最后一个带 ok 字段的 JSON（容忍缩进/多行/前后噪声）。 */
function parseLastJson(text) {
  const t = String(text || '').trim()
  try {
    const j = JSON.parse(t)
    if (j && typeof j === 'object' && Object.hasOwn(j, 'ok')) return j
  } catch { /* 继续找 */ }
  const starts = []
  for (let i = 0; i < t.length; i += 1) if (t[i] === '{') starts.push(i)
  for (let k = starts.length - 1; k >= 0; k -= 1) {
    try {
      const j = JSON.parse(t.slice(starts[k]))
      if (j && typeof j === 'object' && Object.hasOwn(j, 'ok')) return j
    } catch { /* 换下一个起点 */ }
  }
  return null
}
/** 跑一个脚本，收集 stdout 里最后一个 JSON。 */
function runScript(scriptName, args = [], { timeoutMs = 90_000 } = {}) {
  const dir = toolsDir()
  const script = path.join(dir, scriptName)
  if (!fs.existsSync(script)) {
    return Promise.resolve({ ok: false, error: 'script-missing', hint: `找不到脚本：${script}` })
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: path.dirname(dir),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* 已经退了 */ }
      resolve({ ok: false, error: 'timeout', hint: `脚本 ${scriptName} 超过 ${Math.round(timeoutMs / 1000)} 秒没返回` })
    }, timeoutMs)
    child.stdout.on('data', (d) => { out += String(d) })
    child.stderr.on('data', (d) => { err += String(d) })
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ ok: false, error: 'spawn-failed', hint: String((e && e.message) || e) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const parsed = parseLastJson(out)
      if (parsed) return resolve(parsed)
      resolve({
        ok: false,
        error: code === 0 ? 'no-result' : 'script-failed',
        hint: (err.trim() || out.trim()).slice(0, 400) || `退出码 ${code}`
      })
    })
  })
}

/** 端口活着吗（只探 TCP，不发请求）。 */
function portOpen(port) {
  try {
    const r = execFileSync('powershell', ['-NoProfile', '-Command',
      `(Test-NetConnection -ComputerName 127.0.0.1 -Port ${port} -InformationLevel Quiet) -eq $true`
    ], { encoding: 'utf8', timeout: 8000 })
    return String(r).trim().toLowerCase() === 'true'
  } catch { return false }
}

function pythonPath() {
  const dir = toolsDir()
  const venv = path.join(dir, '.venv', 'Scripts', 'python.exe')
  if (fs.existsSync(venv)) return venv
  // 没有自带 venv 就用环境变量或系统 python（读私信要用）
  const env = String(process.env.DOUYIN_PYTHON || '').trim()
  return env || 'python'
}


/** 直接问浏览器：抖音页面上有没有 sessionid（这才是「登没登录」的真相）。 */
async function browserLogin(port = readConfig().port) {
  try {
    const listRes = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(4000) })
    const targets = await listRes.json()
    const page = (targets || []).find((t) => t.type === 'page' && String(t.url || '').includes('douyin.com'))
    if (!page || !page.webSocketDebuggerUrl) return { portOpen: true, page: false, loggedIn: false }
    const cookies = await new Promise((resolve) => {
      const ws = new WebSocket(page.webSocketDebuggerUrl)
      const done = (v) => { try { ws.close() } catch { /* 已关 */ } ; resolve(v) }
      const timer = setTimeout(() => done(null), 5000)
      ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 1, method: 'Network.getAllCookies' })))
      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(ev.data)
          if (msg.id !== 1) return
          clearTimeout(timer)
          done((msg.result && msg.result.cookies) || [])
        } catch { done(null) }
      })
      ws.addEventListener('error', () => { clearTimeout(timer); done(null) })
    })
    if (!Array.isArray(cookies)) return { portOpen: true, page: true, loggedIn: false }
    const has = cookies.some((c) => c.name === 'sessionid' && String(c.domain || '').includes('douyin') && String(c.value || '').length > 10)
    return { portOpen: true, page: true, loggedIn: has, cookieCount: cookies.filter((c) => String(c.domain || '').includes('douyin')).length }
  } catch {
    return { portOpen: false, page: false, loggedIn: false }
  }
}

async function statusSnapshot() {
  const cfg = readConfig()
  const dir = toolsDir(cfg)
  return {
    ok: true,
    version: PLUGIN_VERSION,
    config: cfg,
    checks: {
      edgePath: edgePath(cfg),
      toolsDir: dir,
      scripts: ['dm.mjs', 'im-http.py', 'dm-media.mjs', 'dm-emoji.mjs'].filter((f) => fs.existsSync(path.join(dir, f))),
      python: pythonPath(),
      port: cfg.port,
      portOpen: portOpen(cfg.port)
    },
    tools: REGISTERED.slice(),
    cookie: cookieState(),
    login: await browserLogin((readConfig()).port),
    peer: currentPeer(),
    usage: [
      '私信（发/读/图片/表情）：可以自动，但发信只在用户明确要求时；不得群发。',
      '评论 / @ 人：第一次会被抖音安全验证拦住，验证码插件点不了，需要用户手动过一次；之后能连续操作。仍然必须用户下指令。',
      '刷视频 / 推视频 / 发视频：靠 tools/douyin 里的脚本执行，必须用户下指令。',
      '群发、刷量：不做。',
      '一句话：能干的事不少，但没有一件是插件自己就去干的。'
    ],
    inbound: readConfig().inbound,
    keepAliveMinutes: readConfig().keepAliveMinutes,
    opsIndex: Boolean(OPS_TEXT),
    inbox: (() => { try { return { lines: fs.readFileSync(INBOX, 'utf8').split('\n').filter(Boolean).length, lastAt: (readJson(INBOUND_STATE, {}) || {}).lastAt || '' } } catch { return { lines: 0, lastAt: '' } } })(),
    recent: recentOps(5)
  }
}


/** 从浏览器里把抖音 cookie 抓出来，写成 im-http.py 认的 JSON 文件。 */
async function refreshCookie(port = readConfig().port) {
  const home = process.env.DOUYIN_HOME || path.join(os.homedir(), '.dsh', 'douyin-duty')
  const file = path.join(home, 'douyin_cookie.txt')
  try {
    const listRes = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })
    const targets = await listRes.json()
    const page = (targets || []).find((t) => t.type === 'page' && String(t.url || '').includes('douyin.com'))
      || (targets || []).find((t) => t.type === 'page')
    if (!page || !page.webSocketDebuggerUrl) {
      return { ok: false, error: 'no-page', hint: '没有可用的抖音页面，先起窗口并登录' }
    }
    const cookies = await new Promise((resolve) => {
      const ws = new WebSocket(page.webSocketDebuggerUrl)
      const done = (v) => { try { ws.close() } catch { /* 已关 */ } ; resolve(v) }
      const timer = setTimeout(() => done(null), 8000)
      ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 1, method: 'Network.getAllCookies' })))
      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(ev.data)
          if (msg.id !== 1) return
          clearTimeout(timer)
          if (msg.error) return done(null)
          done((msg.result && msg.result.cookies) || [])
        } catch { done(null) }
      })
      ws.addEventListener('error', () => { clearTimeout(timer); done(null) })
    })
    if (!Array.isArray(cookies) || !cookies.length) {
      return { ok: false, error: 'no-cookies', hint: '浏览器里拿不到 cookie，可能还没登录' }
    }
    const picked = cookies.filter((c) => String(c.domain || '').includes('douyin'))
    if (!picked.some((c) => c.name === 'sessionid')) {
      return { ok: false, error: 'not-logged-in', hint: '没抓到 sessionid —— 窗口里还没登录，先扫码' }
    }
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ cookies: picked }, null, 1), 'utf8')
    logOp({ op: 'cookie.refresh', ok: true, count: picked.length })
    return { ok: true, data: { file, count: picked.length } }
  } catch (err) {
    return { ok: false, error: 'refresh-failed', hint: String((err && err.message) || err) }
  }
}

/** cookie 文件在不在 / 新不新 */
function cookieState() {
  const home = process.env.DOUYIN_HOME || path.join(os.homedir(), '.dsh', 'douyin-duty')
  const file = path.join(home, 'douyin_cookie.txt')
  try {
    const st = fs.statSync(file)
    return { file, exists: true, ageHours: Math.round((Date.now() - st.mtimeMs) / 36e5) }
  } catch {
    return { file, exists: false, ageHours: null }
  }
}


/** 校验 uid 在最近会话里存在（按会话列表比对，不用 sec_uid）。 */
function probePeer(uid, limit = 20) {
  return readConversations(limit).then((r) => {
    if (!r.ok) return r
    const hit = r.data.conversations.find((c) => c.uid === String(uid))
    return hit
      ? { ok: true, data: { uid: hit.uid, messageCount: hit.messageCount, lastAt: hit.lastAt } }
      : { ok: false, error: 'peer-not-found', hint: '最近会话里没有这个 uid：先从「列出最近会话」里挑一个' }
  })
}

/** 校验昵称能不能在界面上找到（干跑一次，不发送） */
function probeNick(nick) {
  const cfg = readConfig()
  return runScript('dm.mjs', ['__probe__', String(nick), String(cfg.port), '--dry', '--why', '绑定会话对象前的校验'], { timeoutMs: 90_000 })
    .then((r) => (r.ok && r.input_found
      ? { ok: true, data: { nick, matched: Boolean(r.matched) } }
      : { ok: false, error: 'nick-not-found', hint: `界面上找不到「${nick}」：两个账号之间要先有一条对话记录（互相发过消息），否则私信列表里根本不会出现这个人；另外昵称要写对方在你列表里显示的名字` }))
}

async function toolPeerBind({ uid, nick }) {
  const u = String(uid || '').trim()
  const n = String(nick || '').trim()
  if (!n) return { ok: false, error: 'missing-nick', hint: '至少要给昵称（对方在私信列表里显示的名字）' }
  const byNick = await probeNick(n)
  if (!byNick.ok) return byNick
  let byUid = null
  if (u) {
    byUid = await probePeer(u)
    if (!byUid.ok) return byUid
  }
  const next = writeConfig({ peer: { uid: u, nick: n, lockedAt: new Date().toISOString() }, defaultPeer: '', defaultNick: '' })
  logOp({ op: 'peer.bind', ok: true, uid: u, nick: n })
  return { ok: true, data: { peer: next.peer, verified: { nick: byNick.data, uid: byUid ? byUid.data : null } } }
}

function toolPeerUnbind() {
  const next = writeConfig({ peer: null, defaultPeer: '', defaultNick: '' })
  logOp({ op: 'peer.unbind', ok: true })
  return { ok: true, data: { peer: next.peer } }
}


/** 跑 im-http --read（不给 peer）：拿到最近的会话列表 + 每个会话的消息。 */
function readConversations(limit = 10) {
  const cfg = readConfig()
  const py = pythonPath()
  if (!py) return Promise.resolve({ ok: false, error: 'python-missing', hint: '缺 tools/douyin/.venv 里的 python' })
  const n = Math.max(1, Math.min(30, Number(limit) || 10))
  return new Promise((resolve) => {
    const child = spawn(py, [path.join(toolsDir(), 'im-http.py'), '--read', '--limit', String(n), '--include-nontext'], {
      cwd: path.dirname(toolsDir()), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => { try { child.kill() } catch { /* 已退 */ } resolve({ ok: false, error: 'timeout', hint: '读会话超时' }) }, 45_000)
    child.stdout.on('data', (d) => { out += String(d) })
    child.stderr.on('data', (d) => { err += String(d) })
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: 'spawn-failed', hint: String((e && e.message) || e) }) })
    child.on('close', () => {
      clearTimeout(timer)
      try {
        const parsed = JSON.parse(out.trim().replace(/^\uFEFF/, ''))
        if (!parsed || parsed.ok !== true) {
          return resolve({ ok: false, error: parsed && parsed.error ? parsed.error : 'bad-output', hint: String((parsed && parsed.hint) || err || '').slice(0, 300) })
        }
        const convs = (parsed.conversations || []).map((c) => {
          const msgs = (c.messages || []).map((m) => ({
            peerId: String(c.peer_uid || ''),
            from: m.from === 'me' ? 'me' : 'them',
            text: m.text || '',
            kind: m.kind && m.kind !== 'unsupported' ? m.kind : 'media',
            time: m.at || ''
          }))
          const last = msgs.length ? msgs[msgs.length - 1] : null
          return {
            uid: String(c.peer_uid || ''),
            convId: c.conv_id || '',
            messageCount: c.message_count || msgs.length,
            lastAt: last ? last.time : '',
            lastText: last ? String(last.text).slice(0, 80) : '',
            messages: msgs
          }
        })
        return resolve({ ok: true, data: { myUid: parsed.my_uid || '', status: parsed.status || '', conversations: convs } })
      } catch {
        resolve({ ok: false, error: 'bad-json', hint: (err || out).slice(0, 300) })
      }
    })
  })
}



/* ── 统一入口：所有脚本调用都走 tools/douyin/bin.mjs（参数只写一处） ── */

function binFile() {
  return path.join(toolsDir(), 'bin.mjs')
}

/** 调 bin.mjs 的一个 verb，返回它最后一行 JSON */
function runBin(args, { timeoutMs = 240_000 } = {}) {
  const bin = binFile()
  if (!fs.existsSync(bin)) return Promise.resolve({ ok: false, error: 'bin-missing', hint: '找不到 tools/douyin/bin.mjs' })
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd: path.dirname(toolsDir()), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
    })
    let so = ''
    let se = ''
    const timer = setTimeout(() => { try { child.kill() } catch { /* 已退 */ } resolve({ ok: false, error: 'timeout', hint: 'bin.mjs 超时' }) }, timeoutMs)
    child.stdout.on('data', (d) => { so += String(d) })
    child.stderr.on('data', (d) => { se += String(d) })
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: 'spawn-failed', hint: String((e && e.message) || e) }) })
    child.on('close', () => {
      clearTimeout(timer)
      const parsed = parseLastJson(so)
      if (parsed) return resolve(parsed)
      resolve({ ok: false, error: 'no-result', hint: (se || so).slice(0, 300) })
    })
  })
}

/* ── 收件箱：定时抓新私信并叫醒会话 ─────────────────────── */

/** 收件箱消息的前缀：设置里 label 决定「XX在抖音说：」 */
function inboundLabel() {
  const lb = String((readConfig().inbound && readConfig().inbound.label) || '').trim()
  return lb || '对方'
}

const pickZone = () => {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone
    return !z || z === 'UTC' ? 'UTC' : z
  } catch { return 'UTC' }
}

function makeWakeMessage(text) {
  return {
    id: (globalThis.crypto && globalThis.crypto.randomUUID) ? globalThis.crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2),
    role: 'user',
    content: [{ type: 'text', text: inboundLabel() + '在抖音说：' + text }],
    source: { kind: 'user', rpcId: 'dsh-douyin-' + Date.now(), clientTimeZone: pickZone() }
  }
}

/** 把一句话推进当前会话（让 agent 醒过来） */
function deliverWake(ctx, text) {
  const agents = (() => { try { return ctx.get('agents') } catch { return null } })()
  if (!agents) return { ok: false, reason: 'agents 服务不可用' }
  const cfg = readConfig()
  const wake = String((cfg.inbound && cfg.inbound.wakeSession) || process.env.DSH_SESSION_ID || '').trim()
  let target = null
  let via = ''
  if (wake && typeof agents.get === 'function') { target = agents.get(wake) || null; via = 'wakeSession' }
  if (!target) {
    try {
      if (typeof agents.roots === 'function') {
        const roots = (agents.roots() || []).filter(Boolean)
        if (roots.length) { target = roots[0]; via = 'roots' }
      }
      if (!target && typeof agents.list === 'function') {
        const list = agents.list() || []
        target = list.find((a) => !a.parentAgent && !a.parent) || list[0] || null
        via = via || 'list'
      }
    } catch { /* 下面统一报错 */ }
  }
  if (!target || typeof target.followup !== 'function') return { ok: false, reason: '没有可叫醒的会话' }
  // 2026-12-08 通道标记：回复前用 tools\channel.mjs last 判断该发哪里
  // 2026-12-11 修：这一行原来用 require（ESM 里没有 require），每次都被 catch 吞掉，
  // 等于「回复前打通道标记」从 12-08 起就没生效过。改成用顶部已 import 的 spawnSync。
  try { spawnSync(process.execPath, [path.join(process.cwd(), 'tools', 'channel.mjs'), 'mark', 'douyin'], { stdio: 'ignore' }) } catch { }
}

/** 抓一次新私信；first=true 时只记时间点（不补历史） */
async function inboundOnce(ctx, { first = false } = {}) {
  const cfg = readConfig()
  const r = await readConversations(5)
  if (!r.ok) return r
  const st = readJson(INBOUND_STATE, { lastAt: '' }) || { lastAt: '' }
  const fresh = []
  for (const c of r.data.conversations) {
    for (const m of c.messages) {
      if (m.from !== 'them') continue
      if (!m.time) continue
      if (st.lastAt && m.time <= st.lastAt) continue
      fresh.push({ uid: c.uid, time: m.time, text: m.text, kind: m.kind })
    }
  }
  fresh.sort((a, b) => String(a.time).localeCompare(String(b.time)))
  if (!fresh.length) return { ok: true, fetched: 0 }
  if (first) {
    writeJson(INBOUND_STATE, { lastAt: fresh[fresh.length - 1].time })
    return { ok: true, fetched: 0, initialized: true }
  }
  for (const m of fresh) {
    try { fs.appendFileSync(INBOX, JSON.stringify({ at: m.time, uid: m.uid, from: 'them', text: m.text, kind: m.kind }) + '\n', 'utf8') } catch { /* 记不下不拦投递 */ }
  }
  writeJson(INBOUND_STATE, { lastAt: fresh[fresh.length - 1].time })
  const text = fresh.map((m) => (m.text && m.text.trim()) ? m.text : '[对方发来' + (m.kind === 'media' ? '图片/表情' : (m.kind || '卡片')) + '·需要我去取]').join('\n')
  const delivered = deliverWake(ctx, text)
  logOp({ op: 'inbound', ok: delivered.ok, count: fresh.length, reason: delivered.reason || '' })
  return { ok: true, fetched: fresh.length, delivered }
}

/** 启动收件箱轮询 */
function startInbox(ctx) {
  // 每轮重新读间隔：设置页改完立刻生效，不用重启
  const everyMs = () => Math.max(5000, Number((readConfig().inbound && readConfig().inbound.everyMs) || 10000))
  let stopped = false
  let timer = null
  const tick = async () => {
    if (stopped) return
    try { guardWindow() } catch { /* 守护失败不影响收件箱 */ }
    try { await inboundOnce(ctx) } catch { /* 下一轮再说 */ }
    if (!stopped) timer = setTimeout(tick, everyMs())
  }
  // 首轮只对齐时间点，避免把历史消息全轰进会话
  inboundOnce(ctx, { first: true }).catch(() => {}).finally(() => { if (!stopped) timer = setTimeout(tick, everyMs()) })
  return () => { stopped = true; if (timer) clearTimeout(timer) }
}


/** 发信/读信前先保证窗口在：端口不通就用 start.ps1 起（dm.mjs 自带起窗会失败）。 */
async function ensureWindow(cfg = readConfig()) {
  if (portOpen(cfg.port)) return { ok: true, already: true }
  const r = await toolWindow({ action: 'open' })
  if (!r.ok) return r
  return { ok: true, started: true }
}


/* ── 操作索引（随插件分发的「能干什么」） ─────────────── */

const OPS_INDEX_FILE = path.join(PLUGIN_ROOT, 'ops-index.md')
let OPS_TEXT = ''
try { OPS_TEXT = fs.readFileSync(OPS_INDEX_FILE, 'utf8') } catch { OPS_TEXT = '' }

/** 精简版：从 ops-index 的「七、精简版」代码块里取，取不到用兜底 */
function opsCompact() {
  const m = OPS_TEXT.match(/## 七、精简版[\s\S]*?```([\s\S]*?)```/)
  if (m && m[1].trim()) return m[1].trim()
  return '【抖音通道】私信/读信/取图 = 插件工具；评论/@/发视频/刷推荐 = 脚本，必须用户下指令；不得主动私聊/群发。全量：调 douyin_ops。'
}

/** 每轮注入控制：新会话首轮必注入，之后每 N 轮一次 */
const OPS_EVERY = 10
const opsTurns = new Map()

function opsShouldInject(sessionId, messageCount) {
  const n = (opsTurns.get(sessionId) || 0) + 1
  opsTurns.set(sessionId, n)
  if (messageCount <= 2) return true
  return n % OPS_EVERY === 0
}


/** 窗口守护：keep 文件在不在、idle-close 在不在；崩了记一笔（不自动反复起窗） */
let windowWasUp = null
let guardLastSpawn = 0
function guardWindow() {
  const cfg = readConfig()
  const up = portOpen(cfg.port)
  if (up) {
    const wsRoot = path.dirname(path.dirname(toolsDir(cfg)))
    const keep = path.join(wsRoot, '_douyin', '.keep-until')
    try {
      if (!fs.existsSync(keep)) {
        touchKeepAlive(cfg)
        logOp({ op: 'guard.keep', ok: true })
      }
    } catch { /* 忽略 */ }
    // idle-close 掉线就补一个（用 pid 文件判断，别用命令行匹配——会漏判导致重复起）
    try {
      const wsRoot2 = path.dirname(path.dirname(toolsDir(cfg)))
      const pidFile = path.join(wsRoot2, '_douyin', '.closer.pid')
      let alive = false
      try {
        const pid = Number(String(fs.readFileSync(pidFile, 'utf8')).trim())
        if (pid > 0) {
          try { process.kill(pid, 0); alive = true } catch { alive = false }
        }
      } catch { alive = false }
      const now = Date.now()
      if (!alive && now - guardLastSpawn > 60_000) {
        guardLastSpawn = now
        spawn(process.execPath, [path.join(toolsDir(cfg), 'idle-close.mjs')], {
          cwd: path.dirname(toolsDir(cfg)), detached: true, stdio: 'ignore', windowsHide: true
        }).unref()
        logOp({ op: 'guard.closer', ok: true, note: 'idle-close 不在，已补起' })
      }
    } catch { /* 忽略 */ }
  } else if (windowWasUp === true) {
    logOp({ op: 'guard.window-lost', ok: false, note: '窗口从开着变成没了（多半是 Edge 崩了）' })
  }
  windowWasUp = up
}

/* ── 工具本体 ─────────────────────────────────────────────── */

async function toolSend({ text, to, why }) {
  const cfg = readConfig()
  if (!cfg.allowSend) return { ok: false, error: 'send-disabled', hint: '设置页里「允许发私信」是关着的' }
  const body = String(text || '').trim()
  if (!body) return { ok: false, error: 'empty-text', hint: '要发的内容是空的' }
  const locked = currentPeer(cfg)
  const asked = String(to || '').trim()
  if (locked && asked && asked !== locked.nick) {
    return { ok: false, error: 'peer-locked', hint: '当前锁定的是「' + locked.nick + '」，要发给别人先解除锁定' }
  }
  const nick = String(asked || (locked && locked.nick) || '').trim()
  if (!nick) return { ok: false, error: 'no-recipient', hint: '还没锁定会话对象' }
  const reason = String(why || '').trim() || '用户要求发这条私信'
  const r = await runBin(['send', body, '--to', nick, '--why', reason], { timeoutMs: 240_000 })
  if (r.ok) touchKeepAlive(cfg)
  logOp({ op: 'dm.send', to: nick, ok: r.ok, chars: body.length, via: 'bin', error: r.error || '' })
  return r.ok ? { ok: true, data: { to: nick, sent: true, detail: r } } : r
}

async function toolRead({ limit }) {
  const cfg = readConfig()
  const locked = currentPeer(cfg)
  const n = Math.max(1, Math.min(50, Number(limit) || 20))
  const r = await runBin(['read', '--limit', String(n)], { timeoutMs: 90_000 })
  if (!r.ok) return r
  const convs = r.conversations || []
  const picked = locked && locked.uid ? convs.filter((c) => c.uid === locked.uid) : convs
  const flat = []
  for (const c of picked) for (const m of c.messages) flat.push({ ...m, peer: (locked && locked.uid === c.uid) ? locked.nick : c.uid })
  touchKeepAlive(cfg)
  logOp({ op: 'dm.read', ok: true, conversations: picked.length, count: flat.length, via: 'bin' })
  return { ok: true, messages: flat, conversations: picked.map((c) => ({ uid: c.uid, nick: (locked && locked.uid === c.uid) ? locked.nick : '', messageCount: c.messageCount })) }
}

async function toolMedia({ kind }) {
  const cfg = readConfig()
  const k = String(kind) === 'emoji' ? 'emoji' : 'image'
  const locked = currentPeer(cfg)
  const args = ['media', '--kind', k]
  if (k === 'image' && locked) args.push('--to', locked.nick)
  const r = await runBin(args, { timeoutMs: 240_000 })
  logOp({ op: 'media.fetch', kind: k, ok: r.ok, via: 'bin' })
  return r.ok ? { ok: true, data: r } : r
}

function toolWindow({ action }) {
  const cfg = readConfig()
  const act = String(action || 'open')
  const ps1 = path.join(toolsDir(), act === 'close' ? 'stop.ps1' : 'start.ps1')
  if (!fs.existsSync(ps1)) return Promise.resolve({ ok: false, error: 'script-missing', hint: ps1 })
  return new Promise((resolve) => {
    const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], {
      cwd: path.dirname(toolsDir()), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => { try { child.kill() } catch { /* 已退 */ } resolve({ ok: false, error: 'timeout', hint: '起窗超时' }) }, 60_000)
    child.stdout.on('data', (d) => { out += String(d) })
    child.stderr.on('data', (d) => { err += String(d) })
    child.on('close', () => {
      clearTimeout(timer)
      const up = portOpen(cfg.port)
      logOp({ op: 'window.' + act, ok: up, port: up })
      if (up && act === 'open') {
        // 预热：用干跑把「消息面板 + 会话」先点开，真实发送就不用再等导航
        const locked = currentPeer(cfg)
        if (locked) {
          runScript('dm.mjs', ['__warm__', locked.nick, String(cfg.port), '--dry', '--why', '起窗后预热面板'], { timeoutMs: 120_000 })
            .then(() => { logOp({ op: 'window.warmup', ok: true }) ; touchKeepAlive(cfg) })
            .catch(() => { logOp({ op: 'window.warmup', ok: false }) })
        }
      }
      resolve(up
        ? { ok: true, data: { action: act, portOpen: true } }
        : { ok: false, error: 'port-unavailable', hint: (err || out).slice(0, 200) || `端口 ${cfg.port} 没起来` })
    })
  })
}

export function apply(ctx) {
  fs.mkdirSync(HOME, { recursive: true })
  fs.mkdirSync(TMP, { recursive: true })

  /* ---------- 工具注册 ---------- */
  const schema = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false })
  const reg = (def) => {
    try {
      REGISTERED.push(def.name)
      ctx.tools.register(def)
    } catch (err) {
      const msg = String((err && err.message) || err)
      try { ctx.logger && ctx.logger.warn && ctx.logger.warn('[dsh-douyin] 工具注册失败 ' + def.name + '：' + msg) } catch { /* 忽略 */ }
    }
  }

  reg({
    name: 'douyin_status',
    description: '抖音通道状态：Edge 路径、脚本是否齐、端口开没开、登录态、锁定对象、收件箱，以及 usage（这个插件允许/不允许做什么）。只读，随时可调。',
    parameters: schema({}),
    async execute() { return await statusSnapshot() }
  })

  reg({
    name: 'douyin_dm_send',
    description: '用本机可见的 Edge 窗口给抖音好友发一条私信。**只在用户明确要求时调用**；不得主动私聊、不得群发。锁定了会话对象时只能发给那个人。发之前要在 why 里写清原因（会记账）。窗口关着会自动起窗，冷启动约 15-20 秒。',
    parameters: schema({
      text: { type: 'string', description: '要发送的正文（纯文本）' },
      to: { type: 'string', description: '收件人昵称（不传就用设置里的默认昵称）' },
      why: { type: 'string', description: '为什么发这条（通道守卫要记账，写成一句原因）' }
    }),
    required: ['text'],
    async execute(args) { return toolSend(args || {}) }
  })

  reg({
    name: 'douyin_dm_read',
    description: '读最近 N 条私信（对方 uid、时间、文本）。只读，随时可调。锁定对象后只读那个人。收件箱轮询会自动叫醒会话，一般不需要主动调这个。',
    parameters: schema({
      limit: { type: 'number', description: '最多读几条，默认 20，上限 50' }
    }),
    async execute(args) { return toolRead(args || {}) }
  })

  reg({
    name: 'douyin_media_fetch',
    description: '把对方最近发来的图片或表情原图抓到本地，返回文件路径供你看图。只读。只在用户提到图/表情、或确实需要看内容时调。',
    parameters: schema({
      kind: { type: 'string', enum: ['image', 'emoji'], description: 'image=聊天图片，emoji=表情原图' }
    }),
    async execute(args) { return toolMedia(args || {}) }
  })

  reg({
    name: 'douyin_cookie_refresh',
    description: '把浏览器里当前登录态的抖音 cookie 同步到插件（读私信要用）。用户登录后调一次即可；读信发现 cookie 缺失时会自动同步。',
    parameters: schema({}),
    async execute() { return refreshCookie() }
  })

  reg({
    name: 'douyin_inbox_check',
    description: '收件箱：手动抓一次新私信，有新的就写进 inbox.jsonl 并叫醒当前会话。定时轮询由插件自己做（间隔可在设置页调，最小 5 秒），平时不用手动调。',
    parameters: schema({}),
    async execute() { return inboundOnce(ctx) }
  })

  reg({
    name: 'douyin_peer_list',
    description: '列出最近的抖音会话（对方 uid、最后一条、时间），用来挑要锁定的对象。只读。注意：**两个账号之间必须先有对话记录**，否则列表里不会出现。',
    parameters: schema({
      limit: { type: 'number', description: '看几个会话，默认 10，上限 30' }
    }),
    async execute(args) { return toolPeerList(args || {}) }
  })

  reg({
    name: 'douyin_peer_bind',
    description: '锁定会话对象：昵称必填（发信靠它），uid 可选。会做可解析校验。**只在用户指定了「跟谁聊」时才调**，别自己挑人。',
    parameters: schema({
      nick: { type: 'string', description: '对方在私信列表里显示的名字（必填）' },
      uid: { type: 'string', description: '对方 uid（可选；填了读信只读这个人）' }
    }, ['nick']),
    async execute(args) { return toolPeerBind(args || {}) }
  })

  reg({
    name: 'douyin_peer_unbind',
    description: '解除会话对象锁定（之后发信必须每次指定收件人）。只在用户要求换人/取消锁定时调。',
    parameters: schema({}),
    async execute() { return toolPeerUnbind() }
  })

  reg({
    name: 'douyin_ops',
    description: '抖音通道的操作索引：能干什么、脚本怎么调、什么必须用户下指令、已知限制。只读。不确定有没有某个功能时先调它。',
    parameters: schema({}),
    async execute() {
      return { ok: true, index: OPS_TEXT || '（ops-index.md 缺失）', compact: opsCompact() }
    }
  })

  reg({
    name: 'douyin_comment',
    description: '在抖音当前视频下发一条评论。**必须用户明确要求**；第一次会被安全验证拦住，需要用户手动过一次（验证码插件点不了）。',
    parameters: schema({ text: { type: 'string', description: '评论正文' } }, ['text']),
    async execute(args) { return runBin(['comment', String((args && args.text) || '')], { timeoutMs: 240_000 }) }
  })

  reg({
    name: 'douyin_feed_scan',
    description: '扫抖音推荐流，返回候选视频清单（昵称/文案/时长/点赞等）。只读。必须用户要求才刷。',
    parameters: schema({ limit: { type: 'number', description: '扫几条，默认 10' } }),
    async execute(args) { return runBin(['feed', '--limit', String((args && args.limit) || 10)], { timeoutMs: 300_000 }) }
  })

  reg({
    name: 'douyin_slideshow',
    description: '把一个抖音视频变成「按时间读得懂」的图版（抽帧→拼接，落到素材库）。必须用户要求才做。',
    parameters: schema({ source: { type: 'string', description: '视频路径或链接' } }, ['source']),
    async execute(args) { return runBin(['slideshow', String((args && args.source) || '')], { timeoutMs: 900_000 }) }
  })

  reg({
    name: 'douyin_voice_note',
    description: '把一句话做成「语音」（TTS + 封面 + 合成 mp4）并发到私信。必须用户要求才发。',
    parameters: schema({
      text: { type: 'string', description: '要说的话' },
      to: { type: 'string', description: '收件人昵称（不传用锁定对象）' },
      why: { type: 'string', description: '为什么发' },
      rate: { type: 'string', description: '语速，如 -25%；哄睡用 -25%~-30%' },
      cover: { type: 'string', description: '封面标题或图片路径，默认「晚安」' },
      sub: { type: 'string', description: '封面的副标题' },
      dry: { type: 'boolean', description: '只合成不发送' }
    }, ['text']),
    async execute(args) {
      const a = args || {}
      const cfg = readConfig()
      const locked = currentPeer(cfg)
      const cmd = ['voice', String(a.text || '')]
      const to = String(a.to || (locked && locked.nick) || '')
      if (to) cmd.push('--to', to)
      cmd.push('--why', String(a.why || '用户要求发语音'))
      if (a.rate) cmd.push('--rate', String(a.rate))
      if (a.cover) cmd.push('--cover', String(a.cover))
      if (a.sub) cmd.push('--sub', String(a.sub))
      if (a.dry) cmd.push('--dry')
      const tts = String(cfg.ttsUrl || '').trim()
      if (!tts) return { ok: false, error: 'tts-not-configured', hint: '这个功能需要本机 TTS 服务：在配置里填 ttsUrl（例如 http://127.0.0.1:48623/tts），或用 bin.mjs voice 并设 TTS_URL 环境变量' }
      process.env.TTS_URL = tts
      const r = await runBin(cmd, { timeoutMs: 600_000 })
      logOp({ op: 'voice.send', ok: r.ok })
      return r
    }
  })

  reg({
    name: 'douyin_send_file',
    description: '把本地文件（视频/音频/图片）发到抖音私信。必须用户要求才发。',
    parameters: schema({
      file: { type: 'string', description: '本地文件绝对路径' },
      to: { type: 'string', description: '收件人昵称（不传用锁定对象）' },
      why: { type: 'string', description: '为什么发' }
    }, ['file']),
    async execute(args) {
      const a = args || {}
      const cfg = readConfig()
      const locked = currentPeer(cfg)
      const to = String(a.to || (locked && locked.nick) || '')
      const cmd = ['file', String(a.file || '')]
      if (to) cmd.push('--to', to)
      cmd.push('--why', String(a.why || '用户要求发文件'))
      return runBin(cmd, { timeoutMs: 300_000 })
    }
  })

  reg({
    name: 'douyin_at',
    description: '（实验）发布时 @ 某人。必须用户要求；参数不稳，失败就报错。',
    parameters: schema({
      text: { type: 'string', description: '正文' },
      to: { type: 'string', description: '@ 谁（昵称）' }
    }),
    async execute(args) {
      const a = args || {}
      const cmd = ['at']
      if (a.text) cmd.push(String(a.text))
      if (a.to) cmd.push('--to', String(a.to))
      return runBin(cmd, { timeoutMs: 600_000 })
    }
  })

  reg({
    name: 'douyin_publish_video',
    description: '（实验）发布视频作品。必须用户要求；参数不稳，失败就报错。',
    parameters: schema({
      file: { type: 'string', description: '视频路径' },
      caption: { type: 'string', description: '文案' }
    }, ['file']),
    async execute(args) {
      const a = args || {}
      const cmd = ['publish', String(a.file || '')]
      if (a.caption) cmd.push('--caption', String(a.caption))
      return runBin(cmd, { timeoutMs: 900_000 })
    }
  })

  reg({
    name: 'douyin_window',
    description: '起/关那个带调试端口的可见 Edge 窗口（发消息前会自动保证它在，一般不用手动调）。关窗会中断下次发信的即时性。',
    parameters: schema({
      action: { type: 'string', enum: ['open', 'close'], description: 'open=起窗口，close=关窗口' }
    }),
    async execute(args) { return toolWindow(args || {}) }
  })

  /* ---------- 操作索引注入（让 agent 每轮知道能干什么） ---------- */
  ctx.effect(() => ctx.on('agent/pre-step', (payload, next) => {
    try {
      const decision = next()
      const agent = payload && payload.agent
      const sessionId = String((agent && (agent.id || (agent.session && agent.session.id))) || '')
      if (!sessionId) return decision
      const messages = Array.isArray(decision && decision.messages) ? decision.messages : null
      if (!messages) return decision
      const ctxId = 'douyin-ops-' + sessionId
      const withoutOld = messages.filter((m) => !(m && m.id === ctxId))
      if (!opsShouldInject(sessionId, withoutOld.length)) {
        return withoutOld.length === messages.length ? decision : { ...decision, messages: withoutOld }
      }
      // 放在最后一条 user 消息之前
      let insertAt = -1
      for (let i = withoutOld.length - 1; i >= 0; i -= 1) {
        const m = withoutOld[i]
        if (m && m.role === 'user') { insertAt = i; break }
      }
      if (insertAt < 0) return decision
      const msg = { id: ctxId, role: 'user', content: [{ type: 'text', text: opsCompact() }], source: { kind: 'douyin-ops' } }
      return { ...decision, messages: [...withoutOld.slice(0, insertAt), msg, ...withoutOld.slice(insertAt)] }
    } catch (err) {
      try { ctx.logger && ctx.logger.warn && ctx.logger.warn('[dsh-douyin] ops 注入跳过: ' + ((err && err.message) || err)) } catch { /* 忽略 */ }
      return next()
    }
  }), 'dsh-douyin: ops index inject')

  /* ---------- 收件箱轮询 ---------- */
  if (readConfig().inbound && readConfig().inbound.enabled !== false) {
    ctx.effect(() => startInbox(ctx), 'dsh-douyin: inbox poller')
  }

  /* ---------- 设置页接口 ---------- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-douyin/status',
    handler: async (req, res) => {
      const body = JSON.stringify(await statusSnapshot())
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(body)
    }
  }), 'dsh-douyin: status route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-douyin/config',
    handler: async (req, res) => {
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(obj))
      }
      if (req.method !== 'POST') return send(405, { ok: false, error: 'method not allowed' })
      let raw = ''
      for await (const chunk of req) raw += chunk
      let body = {}
      try { body = JSON.parse(raw || '{}') } catch { return send(400, { ok: false, error: 'bad json' }) }
      const allow = ['port', 'edgePath', 'toolsDir', 'allowSend', 'autoStartWindow', 'keepAliveMinutes']
      const patch = {}
      for (const k of allow) if (Object.hasOwn(body, k)) patch[k] = body[k]
      if (patch.port !== undefined) patch.port = Number(patch.port) || 9222
      if (patch.keepAliveMinutes !== undefined) patch.keepAliveMinutes = Math.max(0, Math.min(600, Number(patch.keepAliveMinutes) || 0))
      const next = writeConfig(patch)
      send(200, { ok: true, config: next })
    }
  }), 'dsh-douyin: config route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-douyin/action',
    handler: async (req, res) => {
      const send = (obj) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(obj))
      }
      if (req.method !== 'POST') return send({ ok: false, error: 'method not allowed' })
      let raw = ''
      for await (const chunk of req) raw += chunk
      let body = {}
      try { body = JSON.parse(raw || '{}') } catch { /* 空 body 当 open */ }
      const action = String(body.action || 'status')
      if (action === 'status') return send(await statusSnapshot())
      if (action === 'open' || action === 'close') return send(await toolWindow({ action }))
      if (action === 'read') return send(await toolRead({ limit: body.limit }))
      if (action === 'refresh-cookie') return send(await refreshCookie())
      if (action === 'inbox-check') return send(await inboundOnce(ctx))
      if (action === 'inbound') {
        const cur = readConfig()
        const next = writeConfig({ inbound: { ...(cur.inbound || {}), ...(body.inbound || {}) } })
        return send({ ok: true, data: { inbound: next.inbound, note: '开关改动要重启 DSH 才彻底生效' } })
      }
      if (action === 'list-peers') return send(await toolPeerList({ limit: body.limit }))
      if (action === 'bind-peer') return send(await toolPeerBind({ uid: body.uid, nick: body.nick }))
      if (action === 'unbind-peer') return send(toolPeerUnbind())
      if (action === 'test-send') {
        if (!body.text) return send({ ok: false, error: 'empty-text', hint: '测试内容为空' })
        return send(await toolSend({ text: body.text, to: body.to, why: body.why || '设置页测试发送' }))
      }
      send({ ok: false, error: 'unknown-action', hint: action })
    }
  }), 'dsh-douyin: action route')

  ctx.logger?.info?.(`dsh-douyin v${PLUGIN_VERSION} 已加载（数据目录 ${HOME}）`)
}

export const config = {}
