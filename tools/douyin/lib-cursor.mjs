/**
 * 给页面注入一个可见光标：CDP 合成的鼠标事件不会移动系统光标，
 * 所以在页面里放一个红点，跟着我每次点击/滚动的坐标走，方便人看着。
 * 用法：
 *   import { installCursor, click, wheel } from './lib-cursor.mjs'
 *   await installCursor(c)
 *   await click(c, {x,y})
 */
const INSTALL = `
  (() => {
    if (window.__dshCursor) return true;
    const dot = document.createElement('div');
    dot.id = '__dsh_cursor';
    dot.style.cssText = 'position:fixed;left:-100px;top:-100px;width:20px;height:20px;margin:-10px 0 0 -10px;'
      + 'border-radius:50%;background:rgba(255,58,92,.35);border:2px solid #ff3a5c;pointer-events:none;'
      + 'z-index:2147483647;box-shadow:0 0 10px rgba(255,58,92,.7);transition:left .06s linear, top .06s linear;';
    const ring = document.createElement('div');
    ring.id = '__dsh_ring';
    ring.style.cssText = 'position:fixed;left:-100px;top:-100px;width:20px;height:20px;margin:-10px 0 0 -10px;'
      + 'border-radius:50%;border:2px solid rgba(255,58,92,.9);pointer-events:none;z-index:2147483646;opacity:0;';
    const mount = () => { document.documentElement.appendChild(dot); document.documentElement.appendChild(ring); };
    if (document.body) mount(); else addEventListener('DOMContentLoaded', mount, { once: true });
    window.__dshCursor = {
      move(x, y) { dot.style.left = x + 'px'; dot.style.top = y + 'px'; },
      pulse() {
        ring.style.left = dot.style.left; ring.style.top = dot.style.top;
        ring.style.opacity = '1';
        ring.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(2.4)' }], { duration: 420 })
          .onfinish = () => { ring.style.opacity = '0'; };
      },
    };
    return true;
  })()
`

export async function installCursor(c) {
  await c.ev(INSTALL)
}

export async function moveCursor(c, x, y) {
  await c.ev(`(() => { if (!window.__dshCursor) return false; window.__dshCursor.move(${Math.round(x)}, ${Math.round(y)}); return true })()`)
}

export async function click(c, p) {
  await installCursor(c)
  await moveCursor(c, p.x, p.y)
  await new Promise((r) => setTimeout(r, 120))
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0 })
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 })
  await c.ev(`(() => { window.__dshCursor && window.__dshCursor.pulse(); return true })()`)
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 })
}

export async function wheel(c, { x, y, deltaY }) {
  await installCursor(c)
  await moveCursor(c, x, y)
  await new Promise((r) => setTimeout(r, 80))
  await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
}
