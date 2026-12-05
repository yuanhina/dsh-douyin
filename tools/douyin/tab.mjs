/**
 * 后台标签页 —— 2026-11-29 修他说的那个 bug
 *
 * 毛病：watch.mjs / grab-audio.mjs 以前用 `PUT /json/new?<url>` 开标签，
 * 会在**他正在用的那个窗口**里弹一个新标签并抢焦点，看起来就是「在两个标签里来回切换」。
 *
 * 现在改成走浏览器级的 Target.createTarget，带 background:true ——
 * 标签在后台建，不激活、不打断他。
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 开一个后台标签，返回 { targetId, wsUrl } */
export async function openBackgroundTab(port, url) {
  const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
  const ws = new WebSocket(ver.webSocketDebuggerUrl)
  let id = 0
  const pend = new Map()
  const send = (m, p = {}) => new Promise((res) => {
    const i = ++id
    pend.set(i, res)
    ws.send(JSON.stringify({ id: i, method: m, params: p }))
  })
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id) }
  })
  await new Promise((r) => ws.addEventListener('open', r, { once: true }))
  const created = await send('Target.createTarget', { url, background: true })
  ws.close()
  if (!created || !created.targetId) throw new Error('createTarget 失败')

  // 等这个 target 的可调试 ws 出现
  let wsUrl = ''
  for (let i = 0; i < 30 && !wsUrl; i += 1) {
    await sleep(200)
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    const hit = list.find((t) => t.id === created.targetId)
    if (hit && hit.webSocketDebuggerUrl) wsUrl = hit.webSocketDebuggerUrl
  }
  if (!wsUrl) throw new Error('拿不到新标签的调试地址')
  return { targetId: created.targetId, wsUrl }
}

/** 关掉这个后台标签（走浏览器级 closeTarget，不走 /json/close；后者会激活别的标签） */
export async function closeTab(port, targetId) {
  try {
    const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
    const ws = new WebSocket(ver.webSocketDebuggerUrl)
    await new Promise((r) => ws.addEventListener('open', r, { once: true }))
    ws.send(JSON.stringify({ id: 1, method: 'Target.closeTarget', params: { targetId } }))
    await sleep(300)
    ws.close()
  } catch { /* ignore */ }
}
