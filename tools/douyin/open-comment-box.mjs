/**
 * open-comment-box —— 点开「留下你的精彩评论吧」那个输入框
 */
﻿const port=process.argv[2]||"9222";
const list=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page=list.find(t=>t.type==="page"&&/douyin/.test(t.url));
const ws=new WebSocket(page.webSocketDebuggerUrl);let id=0;const pend=new Map();
await new Promise(r=>ws.addEventListener("open",r,{once:true}));
ws.addEventListener("message",e=>{const m=JSON.parse(e.data);if(m.id&&pend.has(m.id)){const{res}=pend.get(m.id);pend.delete(m.id);res(m.result)}});
const send=(method,params={})=>new Promise(res=>{const mid=++id;pend.set(mid,{res});ws.send(JSON.stringify({id:mid,method,params}))});
const ev=async(expr)=>{const r=await send("Runtime.evaluate",{expression:`JSON.stringify((() => { ${expr} })())`,returnByValue:true});if(r.exceptionDetails)return {error:1};try{return JSON.parse(r.result.value)}catch{return null}};
const p=await ev(`const e=[...document.querySelectorAll("span,div,p")].find(x=>(x.innerText||"").trim()==="留下你的精彩评论吧"&&x.getBoundingClientRect().width>0); if(!e)return null; e.scrollIntoView({block:"center"}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}`);
console.log(JSON.stringify({ph:p}));
if(p&&p.x){ await send("Input.dispatchMouseEvent",{type:"mouseMoved",x:p.x,y:p.y,button:"none",buttons:0}); await send("Input.dispatchMouseEvent",{type:"mousePressed",x:p.x,y:p.y,button:"left",buttons:1,clickCount:1}); await send("Input.dispatchMouseEvent",{type:"mouseReleased",x:p.x,y:p.y,button:"left",buttons:0,clickCount:1}); await new Promise(r=>setTimeout(r,1800)); }
const res=await ev(`const e=[...document.querySelectorAll("[contenteditable=\\"true\\"]")].find(x=>x.getBoundingClientRect().width>0); return { hasEditor: Boolean(e) }`);
console.log(JSON.stringify(res)); ws.close();
