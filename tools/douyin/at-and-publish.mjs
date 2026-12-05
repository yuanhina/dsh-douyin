/**
 * 一条龙：@ 选择器 -> 选中「示例用户」-> 校验是否变成真 @ 芯片 -> 补正文 -> 发布。
 * 没变成芯片就不发，宁可失败也不发一段没人收到的假 @。
 */
import { NICK } from './paths.mjs'
import { writeFileSync } from 'node:fs'
const PORT = 9222
const OUT = `${HOME}/shots`
const NAME = process.argv[2] || process.env.DOUYIN_NICK || ''
const TEXT = process.argv[3] || '这条真的像把星星关在山里了。'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const say = (o) => console.log(JSON.stringify(o))

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && /douyin/.test(t.url))
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pend = new Map()
await new Promise((res) => ws.addEventListener('open', res, { once: true }))
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { res } = pend.get(m.id); pend.delete(m.id); res(m.result) } })
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pend.set(mid, { res }); ws.send(JSON.stringify({ id: mid, method, params })) })
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `JSON.stringify((() => { ${expr} })())`, returnByValue: true })
  if (r.exceptionDetails) return { error: String(r.exceptionDetails.exception?.description || '').slice(0, 160) }
  try { return JSON.parse(r.result.value) } catch { return null }
}
const clickAt = async (p) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0 })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 })
}
const editorState = () => ev(`
  const ed=[...document.querySelectorAll('[contenteditable="true"]')].find(e=>e.getBoundingClientRect().width>0);
  if(!ed) return { none:true };
  return { text:(ed.innerText||'').trim().slice(0,120), chip: Boolean(ed.querySelector('.douyin_mention_word, [class*="mention"]')) };
`)

// 1) 点进输入框并清空
let st = await editorState()
if (st.none) { say({ ok: false, error: '没有输入框' }); ws.close(); process.exit(1) }
let box = null
for (let i = 0; i < 5 && !box; i++) {
  box = await ev(`const e=[...document.querySelectorAll('[contenteditable="true"]')].find(x=>x.getBoundingClientRect().width>0); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}`)
  if (!box) { await sleep(800) }
}
if (!box) { say({ ok: false, error: '取不到输入框坐标' }); ws.close(); process.exit(1) }
await clickAt(box); await sleep(300)
await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 })
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 })
await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
await sleep(400)

// 2) 打 @，等候选
await send('Input.insertText', { text: '@' })
await sleep(1800)
const opts = await ev(`
  const rows=[...document.querySelectorAll('div,li,span')].filter(e=>{
    const r=e.getBoundingClientRect();
    if(r.width<50||r.height<20||r.height>70) return false;
    return (e.innerText||'').trim().startsWith(${JSON.stringify(NAME)});
  }).map(e=>{const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,h:Math.round(r.height),w:Math.round(r.width)}});
  return { n: rows.length, first: rows[0]||null };
`)
say({ step: 'options', opts })
if (!opts || !opts.first) { say({ ok: false, error: '候选里没有 ' + NAME }); ws.close(); process.exit(1) }
await clickAt(opts.first); await sleep(1200)

// 3) 校验芯片
st = await editorState()
say({ step: 'after-pick', st })
if (!st || !st.chip) { say({ ok: false, error: '没变成真 @ 芯片，停止发布' }); ws.close(); process.exit(1) }

// 4) 补正文
await send('Input.insertText', { text: ' ' + TEXT })
await sleep(800)

// 5) 发布
const btn = await ev(`
  const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
  const ed=[...document.querySelectorAll('[contenteditable="true"]')].find(vis);
  if(!ed) return null;
  const er=ed.getBoundingClientRect(); let scope=ed.parentElement;
  for(let d=0;scope&&d<8;d++,scope=scope.parentElement){
    const svgs=[...scope.querySelectorAll('svg')].filter(e=>vis(e)&&/fe2c55/i.test(e.innerHTML||''));
    const c=svgs.filter(e=>{const r=e.getBoundingClientRect();return r.width>=20&&r.height>=20});
    if(!c.length) continue;
    c.sort((a,b)=>{const ar=a.getBoundingClientRect(),br=b.getBoundingClientRect();return Math.abs(ar.y-er.bottom)-Math.abs(br.y-er.bottom)});
    let e=c[0]; for(let up=0;up<4&&e;up++,e=e.parentElement){const r=e.getBoundingClientRect();if(vis(e)&&r.width>=24&&r.height>=24)return {x:r.x+r.width/2,y:r.y+r.height/2}}
  }
  return null;
`)
if (!btn || btn.x === undefined) { say({ ok: false, error: '找不到发布按钮' }); ws.close(); process.exit(1) }
await clickAt(btn)
await sleep(4500)

const after = await ev(`
  const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
  const rows=[...document.querySelectorAll('[data-e2e="comment-item"]')].filter(vis);
  const hit=rows.some(n=>(n.innerText||'').replace(/\\s/g,'').includes(${JSON.stringify(TEXT.replace(/\s/g, ''))}));
  const ed=[...document.querySelectorAll('[contenteditable="true"]')].find(vis);
  const left=(ed?ed.innerText:'').trim().length;
  return { hit, rows: rows.length, left };
`)
say({ step: 'after-publish', after })
const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 })
writeFileSync(`${OUT}\\at-final.jpg`, Buffer.from(shot.data, 'base64'))
ws.close()
