/**
 * 用 CDP 让 Edge 正常退出（Browser.close），这样配置里不会留「上次是崩溃退出」的标记，
 * 下次启动就不会弹「还原页面」那块东西。
 * 用法: node tools\douyin\quit-browser.mjs [端口]
 */
const PORT = Number(process.argv[2] || 9222)

let wsUrl = ''
try {
  const info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(3000) })).json()
  wsUrl = info.webSocketDebuggerUrl || ''
} catch {
  console.log(JSON.stringify({ ok: false, error: 'port closed' }))
  process.exit(0)
}
if (!wsUrl) { console.log(JSON.stringify({ ok: false, error: 'no browser ws' })); process.exit(1) }

try {
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
    setTimeout(reject, 3000)
  })
  ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
  await new Promise((r) => setTimeout(r, 1500))
  try { ws.close() } catch { /* ignore */ }
  console.log(JSON.stringify({ ok: true, action: 'Browser.close sent' }))
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: String(error.message || error).slice(0, 120) }))
  process.exit(1)
}
