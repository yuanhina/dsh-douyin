/**
 * 抖音发布 v4（2026-11-30 夜里第三版）
 *
 * 这一版只改一件事：**先把卡住的原因治掉**。
 *   - 挂上 Page.javascriptDialogOpening → 自动接受（「是否离开网站」这种 beforeunload 确认框）；
 *   - 每次导航都带超时，超时不干等，直接报错并截图；
 *   - 进度写进 logs\publish.md（后台跑也看得见），不只靠 stdout。
 *
 * 用法：
 *   node tools\douyin\publish-video.mjs <视频> "<标题>" [端口] [--publish]
 */
import { HOME } from './paths.mjs'
import fs from 'node:fs'
import path from 'node:path'

const FILE = process.argv[2]
const TITLE = process.argv[3] || ''
const PORT = Number(process.argv[4] || 9222)
const DO_PUBLISH = process.argv.includes('--publish')
const SHOTS = `${HOME}/shots`
const LOGF = `${HOME}/logs/publish.md`
const UPLOAD = 'https://creator.douyin.com/creator-micro/content/upload'
const MANAGE = 'https://creator.douyin.com/creator-micro/content/manage'

if (!FILE || !fs.existsSync(FILE)) { console.log(JSON.stringify({ ok: false, error: '视频路径不对' })); process.exit(1) }

const log = (msg) => {
  const line = `- ${new Date().toLocaleString('zh-CN', { hour12: false })} · ${msg}`
  fs.appendFileSync(LOGF, line + '\n', 'utf8')
  console.log(line)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin\.com/.test(t.url || ''))
if (!page) { log('没有抖音页面'); process.exit(2) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
const pending = new Map()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return }
  if (m.method === 'Page.javascriptDialogOpening') {
    log(`弹窗：${m.params.type} 「${(m.params.message || '').slice(0, 40)}」→ 自动点确定`)
    ws.send(JSON.stringify({ id: ++seq, method: 'Page.handleJavaScriptDialog', params: { accept: true } }))
  }
})
const send = (method, params = {}, timeout = 20000) => new Promise((resolve, reject) => {
  const id = ++seq
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`超时：${method}`)) }, timeout)
  pending.set(id, (m) => { clearTimeout(timer); m.error ? reject(new Error(m.error.message)) : resolve(m.result) })
  ws.send(JSON.stringify({ id, method, params }))
})
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value
const shoot = async (name) => {
  try {
    const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 72 }, 15000)
    fs.writeFileSync(`${SHOTS}\\${name}`, Buffer.from(s.data, 'base64'))
  } catch { /* 截图失败不致命 */ }
}

await send('Page.enable'); await send('DOM.enable'); await send('Runtime.enable')
log(`开始：${path.basename(FILE)} → 「${TITLE}」${DO_PUBLISH ? '' : '（只跑到上传，不发布）'}`)

// 导航（带超时；beforeunload 由上面的弹窗处理器接管）
try {
  await send('Page.navigate', { url: UPLOAD }, 25000)
} catch (e) {
  log('打开上传页失败：' + e.message)
  await shoot('v4-navfail.jpg')
  process.exit(3)
}
await sleep(7000)

// 塞文件
let inputId = null
for (let i = 0; i < 20; i += 1) {
  const doc = await send('DOM.getDocument', { depth: -1, pierce: true })
  const q = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type=file]' }).catch(() => null)
  if (q?.nodeId) { inputId = q.nodeId; break }
  await sleep(1500)
}
if (!inputId) { log('页面上没有 file input'); await shoot('v4-noinput.jpg'); process.exit(4) }
await send('DOM.setFileInputFiles', { nodeId: inputId, files: [path.resolve(FILE)] })
log('文件已塞进上传框')

// 等转码
let state = null
for (let i = 0; i < 60; i += 1) {
  await sleep(3000)
  state = await ev(`(() => {
    const t = document.body.innerText || '';
    const b = [...document.querySelectorAll('button')].find(x => /primary-cECiOJ/.test(String(x.className)) && /发布/.test(x.textContent || ''));
    return { busy: /上传中|处理中|转码中|合成中|生成中/.test(t), hasBtn: !!b, disabled: b ? (/disabled/.test(String(b.className)) || !!b.disabled) : true };
  })()`)
  if (state?.hasBtn && !state.busy && !state.disabled) break
}
log('上传状态：' + JSON.stringify(state))
await shoot('v4-ready.jpg')

// 填标题（真打字）
let titled = false
if (TITLE) {
  const focused = await ev(`(() => {
    const eds = [...document.querySelectorAll('div[contenteditable="true"]')].filter(n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 });
    const box = eds.find(n => /editor-kit|zone-container/.test(String(n.className))) || eds[0];
    if (!box) return false;
    box.scrollIntoView({ block: 'center' });
    box.focus();
    const sel = window.getSelection(), range = document.createRange();
    range.selectNodeContents(box); range.collapse(true);
    sel.removeAllRanges(); sel.addRange(range);
    return true;
  })()`)
  if (focused) {
    await send('Input.insertText', { text: TITLE })
    await sleep(1000)
    titled = await ev(`(() => [...document.querySelectorAll('div[contenteditable="true"]')].some(n => (n.innerText || '').includes(${JSON.stringify(TITLE)})))()`)
  }
  log('标题：' + (titled ? '已填' : '没填上'))
}
if (!titled) { await shoot('v4-notitle.jpg'); log('停止：标题填不上，不发'); process.exit(5) }
await shoot('v4-titled.jpg')

if (!DO_PUBLISH) { log('（只验到这一步）'); ws.close(); process.exit(0) }

// 点发布
const clicked = await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => /primary-cECiOJ/.test(String(x.className)) && /发布/.test(x.textContent || ''));
  if (!b) return false;
  b.scrollIntoView({ block: 'center' }); b.click(); return true;
})()`)
log('点发布：' + clicked)
await sleep(3500)

const conf = await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => /primary-cECiOJ/.test(String(x.className)) && /确定|确认/.test(x.textContent || '') && x.getBoundingClientRect().width > 0);
  if (!b) return null;
  b.click(); return (b.textContent || '').trim();
})()`)
log('确认框：' + (conf || '没有'))
await sleep(4000)

// 回读
try { await send('Page.navigate', { url: MANAGE }, 30000) } catch (e) { log('去作品管理失败：' + e.message) }
await sleep(9000)
const text = await ev(`(() => (document.body.innerText || '').replace(/\\s+/g, ' '))()`)
const re = /(无作品描述|.{0,40}?)(?:编辑作品\s*设置权限\s*作品置顶\s*分享\s*删除作品)\s*(\d{4}年\d{1,2}月\d{1,2}日\s+\d{1,2}:\d{2})\s*(已发布|审核中|未通过)/g
const items = []
let m
while ((m = re.exec(text)) !== null) items.push({ title: m[1].trim(), time: m[2], status: m[3] })
const hits = items.filter((i) => i.title.includes(TITLE)).length
await shoot('v4-after.jpg')
log(`回读：作品 ${items.length} 条，唯一标题命中 ${hits} 条 → ${hits === 1 ? '成功' : '对不上'}`)
console.log(JSON.stringify({ ok: hits === 1, hits, count: items.length, items }, null, 2))
ws.close()
