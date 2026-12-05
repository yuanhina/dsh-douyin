/**
 * comment-on-modal —— 在弹窗式评论区里发一条评论（node comment-on-modal.mjs "正文"）
 */
﻿const port='9222'; const text=process.argv[2];
const j=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page=j.find(t=>t.type==='page'&&/douyin/.test(t.url));
const ws=new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r=>ws.addEventListener('open',r,{once:true}));
let id=0;const pend=new Map();
ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pend.has(m.id)){const{res}=pend.get(m.id);pend.delete(m.id);res(m.result)}});
const send=(m,p={})=>new Promise(res=>{const mid=++id;pend.set(mid,{res});ws.send(JSON.stringify({id:mid,method:m,params:p}))});
const ev=async(e)=>{const r=await send('Runtime.evaluate',{expression:`JSON.stringify((()=>{${e}})())`,returnByValue:true});try{return JSON.parse(r.result.value)}catch{return null}};
const click=async(p)=>{await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y,button:'none',buttons:0});await send('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',buttons:1,clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',buttons:0,clickCount:1});};
const ph=await ev(`const p=[...document.querySelectorAll('span,div,p')].find(x=>((x.innerText||'').trim()==='留下你的精彩评论吧')&&x.getBoundingClientRect().width>0&&x.children.length===0); if(!p)return null; const r=p.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}`);
console.log('placeholder', JSON.stringify(ph));
let ed=null;
if(ph){ await click(ph); await new Promise(r=>setTimeout(r,2000));
  ed=await ev(`const e=[...document.querySelectorAll('[contenteditable="true"]')].find(x=>x.getBoundingClientRect().width>0); if(!e)return null; const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}`);
}
console.log('editor', JSON.stringify(ed));
if(ed){
  await click(ed); await new Promise(r=>setTimeout(r,600));
  await send('Input.insertText',{text}); await new Promise(r=>setTimeout(r,900));
  for(const t of ['rawKeyDown','char','keyUp']) await send('Input.dispatchKeyEvent',{type:t,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:t==='char'?'\r':undefined});
  await new Promise(r=>setTimeout(r,3500));
  const after=await ev(`const e=[...document.querySelectorAll('[contenteditable="true"]')].find(x=>x.getBoundingClientRect().width>0); return {left:(e?e.innerText:'').trim().slice(0,40)}`);
  console.log('after', JSON.stringify(after));
}
ws.close();
