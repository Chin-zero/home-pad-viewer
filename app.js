'use strict'
const el=id=>document.getElementById(id)
const version='1.0.0'
const db=new Promise((resolve,reject)=>{
 const r=indexedDB.open('home-pad-viewer-local',1)
 r.onupgradeneeded=()=>r.result.createObjectStore('local')
 r.onsuccess=()=>resolve(r.result)
 r.onerror=()=>reject(r.error)
})
async function local(key,val){
 const base=await db
 return new Promise((resolve,reject)=>{
  const t=base.transaction('local',val===undefined?'readonly':'readwrite')
  const s=t.objectStore('local'),req=val===undefined?s.get(key):s.put(val,key)
  t.oncomplete=()=>resolve(req.result)
  t.onabort=()=>reject(t.error)
 })
}
let frame,reg,pending=Promise.resolve(),latest=null,shown=false
function msg(label,fn,title='确定'){
 const bar=el('alerts');bar.textContent=label+' '
 const btn=document.createElement('button');btn.textContent=title
 btn.onclick=()=>{bar.replaceChildren();if(fn)fn()}
 bar.append(btn)
}
function offline(){el('status').textContent='离线资源已就绪 · v'+version}
async function check(manual=false){
 if(!reg){if(manual)msg('尚未完成离线安装，请联网后重试');return}
 try{
  await reg.update()
  if(reg.waiting)offer()
  else if(manual&&!reg.installing)msg('当前版本 v'+version+'，未发现新版本')
 }catch{if(manual)msg('暂时无法检查更新，可以继续使用本地模型')}
}
function offer(){
 if(!reg.waiting||!navigator.serviceWorker.controller)return
 msg('有新版本，保留本机布局',()=>{
  if(!reg.waiting)return location.reload()
  if(frame)frame.contentWindow.postMessage('save-now','*')
  setTimeout(async()=>{try{await pending;reg.waiting?.postMessage('upgrade')}catch{msg('本机保存失败，请先导出布局')}},400)
 },'立即更新')
 const later=document.createElement('button');later.textContent='稍后';later.onclick=()=>el('alerts').replaceChildren();el('alerts').append(later)
}
async function setup(){
 const sw=navigator.serviceWorker
 let controlled=!!sw.controller
 sw.oncontrollerchange=()=>{if(controlled)location.reload();else controlled=true}
 reg=await sw.register('./sw.js',{updateViaCache:'none'})
 reg.onupdatefound=()=>{const w=reg.installing;if(w)w.onstatechange=()=>{if(w.state==='installed')setTimeout(offer,80)}}
 await sw.ready;offline();offer()
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()})
 setInterval(()=>{if(!document.hidden)check()},3600000)
}
setup().catch(()=>el('status').textContent='离线资源未就绪，请联网后重新打开')
if(window.navigator.standalone||matchMedia('(display-mode: standalone)').matches)el('install').textContent='已经从主屏幕打开，请导入你的本机模型。'
function sendSave(ok){frame?.contentWindow.postMessage({saved:ok},'*')}
window.addEventListener('message',e=>{
 if(!frame||e.source!==frame.contentWindow||!e.data)return
 const {kind,text}=e.data
 if(kind==='ready'){shown=true;el('intro').hidden=true;return}
 if(kind==='check'){check(true);return}
 if(typeof text!=='string')return
 if(kind==='save'&&text.length<2000000){
  latest=text;pending=local('state',text)
  pending.then(()=>sendSave(true),()=>{sendSave(false);msg('本机存储不足，请导出布局')})
 }else if(kind==='png'||kind==='json'){
  const img=kind==='png',file=new File([img?Uint8Array.from(atob(text),s=>s.charCodeAt(0)):text],img?'Home.png':'Home.json',{type:img?'image/png':'application/json'})
  msg('已准备好 '+file.name,async()=>{
   try{if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file]});return}}catch(err){if(err.name==='AbortError')return}
   const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  },'保存到文件')
 }
})
async function openModel(file,known){
 const buffer=await file.arrayBuffer()
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),v=>v.toString(16).padStart(2,'0')).join('')
 if(known&&known!==digest)throw Error('本机文件已变化，请重新选择可信的离线副本。')
 const state=await local('state')
 let page=new TextDecoder().decode(buffer)
 if(!page.includes('function startPad()')||!page.includes('function importData(a)')||!page.includes('const hostBridge=')||!page.includes("connect-src 'none'")||!page.includes('startPad();draw();'))throw Error('请选择兼容的离线 HTML 文件，请勿选择布局 JSON 或下载说明页。')
 if(!known&&!window.confirm('只打开你信任的离线模型。文件包含本地运行的脚本，确认这是你自己的离线版吗？'))return
 const bridge="const hostBridge={postMessage:m=>parent.postMessage(m,'*')};window.addEventListener('message',e=>{if(e.source!==parent)return;if(e.data==='save-now')writeSnapshot();else if(typeof e.data?.saved==='boolean')window.boyaSaved(e.data.saved)})"
 page=page.replace(/^const hostBridge=.*$/m,()=>bridge)
 .replace('<span>本机离线版 · 设备模拟</span>', '<button onclick="parent.postMessage({kind:&quot;check&quot;},&quot;*&quot;)">检查更新 · '+version+'</button>')
 .replace('startPad();draw();',()=> 'window.__boyaState='+JSON.stringify(state||'').replaceAll('<','\\u003c')+';startPad();draw();parent.postMessage({kind:"ready"},"*");')
 .replace('</script></html>',()=> '\n'+window.roomControls+'\n</script></html>')
 if(!window.roomControls||!page.includes('kind:"ready"'))throw Error('程序加载失败，请重新打开。')
 await local('model',{file,digest})
 navigator.storage?.persist?.().catch(()=>{})
 frame=document.createElement('iframe');frame.title='3D 空间';frame.setAttribute('sandbox','allow-scripts allow-downloads')
 frame.srcdoc=page;document.body.append(frame)
 setTimeout(()=>{if(!shown)msg('模型未能启动，请检查 WebGL 后重试',()=>location.reload(),'重载')},12000)
}
el('pick').onchange=async e=>{
 const file=e.target.files[0];if(!file)return
 try{if(file.size>5000000)throw Error('文件过大，请选择完整的离线版 HTML');await openModel(file)}
 catch(err){msg(err.message)}e.target.value=''
}
local('model').then(entry=>entry&&openModel(entry.file,entry.digest)).catch(err=>msg('无法打开本地模型 · '+err.message))
