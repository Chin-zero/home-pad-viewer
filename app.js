'use strict'
const el=id=>document.getElementById(id)
const version='1.10.4'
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

let frozen=false
async function swapModel(next,restore=false){
 if(frozen||!frame)return
 const previous=await local('model')
 if(!previous?.file&&!previous?.bytes)throw Error('当前模型尚未保存')
 if(!restore&&previous.digest===next.digest){msg('所选文件已是当前模型');return}
 if(!confirm(restore?'恢复上次更换前的模型与布局？会备份当前版本，账单保持不变。':'确认换成这份可信的本机模型？会保留原布局记录，并备份更换前的版本。'))return
 const base=await db
 const state=await new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{window.removeEventListener('message',receive);reject(Error('没有收到当前布局，请稍后重试'))},5000)
  function receive(e){
   if(e.source!==frame.contentWindow||e.data?.kind!=='modelBackup'||typeof e.data.text!=='string')return
   clearTimeout(timeout);window.removeEventListener('message',receive)
   resolve(e.data.text)
  }
  window.addEventListener('message',receive)
  frame.contentWindow.postMessage('model-backup','*')
 })
 frozen=true
 try{
  await pending
  const chosen=restore?next.entry:next
  await new Promise((resolve,reject)=>{
   const t=base.transaction('local','readwrite'),s=t.objectStore('local')
   t.oncomplete=resolve;t.onabort=()=>reject(t.error)
   s.put({entry:previous,state},'lastModel')
   s.put(chosen,'model')
   s.put(restore?next.state:state,'state')
  })
  location.reload()
 }catch(e){frozen=false;throw e}
}
async function restoreModel(){
 try{
  const backup=await local('lastModel')
  if(!backup?.entry?.file&&!backup?.entry?.bytes)return msg('还没有旧模型备份')
  await swapModel(backup,true)
 }catch{msg('恢复失败，已保留当前数据')}
}

function sendSave(ok){frame?.contentWindow.postMessage({saved:ok},'*')}
window.addEventListener('message',e=>{
 if(!frame||e.source!==frame.contentWindow||!e.data)return
 const {kind,text}=e.data
 if(kind==='ready'){shown=true;el('intro').hidden=true;return}
 if(kind==='check'){check(true);return}
 if(typeof text!=='string')return
 if(frozen)return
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
async function readModelFile(file,meter=false){
 if(file.size>10000000)throw Error('请选 10 MB 以内的模型包')
 const buf=await file.arrayBuffer(),v=new DataView(buf)
 const u16=p=>v.getUint16(p,true),u32=p=>v.getUint32(p,true)
 if(buf.byteLength<4||u32(0)!==0x04034b50){
  if(meter){if(file.size>300000)throw Error('请选择私有 ZIP 或 electricity.json');return file}
  if(file.size>5000000||/\.zip$/i.test(file.name))throw Error('请选择完整的模型 ZIP 或 HTML 文件')
  return file
 }
 const invalid=()=>{throw Error('模型包不完整，请重新下载 ZIP')}
 let end=buf.byteLength-22
 for(;end>=Math.max(0,buf.byteLength-65557);end--)if(u32(end)===0x06054b50&&end+22+u16(end+20)===buf.byteLength)break
 if(end<0||end<buf.byteLength-65557||u16(end+4)||u16(end+6))invalid()
 const count=u16(end+10),dir=u32(end+16)
 if(count>512||dir+u32(end+12)!==end)invalid()
 let entry=null,pos=dir
 for(let n=0;n<count;n++){
  if(pos+46>end||u32(pos)!==0x02014b50)invalid()
  const len=u16(pos+28),next=pos+46+len+u16(pos+30)+u16(pos+32)
  if(next>end)invalid()
  const path=new TextDecoder().decode(new Uint8Array(buf,pos+46,len))
  if((meter?/^(?:[\w.-]+\/)?electricity\.json$/i:/^(?:[\w.-]+\/)?BoyaHome\.html$/i).test(path)){
   if(entry!==null)invalid()
   entry=pos
  }
  pos=next
 }
 if(meter&&entry===null)throw Error('该 ZIP 未包含 electricity.json，请确认选择了最新版私有包')
 if(entry===null)throw Error('没找到 BoyaHome.html，请选择完整的模型包，不要选择 Swift 工程')
 const local=u32(entry+42),size=u32(entry+24),packed=u32(entry+20),method=u16(entry+10)
 if(size>(meter?300000:5000000)||!size||local+30>dir||u32(local)!==0x04034b50||u16(entry+8)&1||u16(local+8)!==method)invalid()
 const start=local+30+u16(local+26)+u16(local+28)
 if(start+packed>dir)invalid()
 const part=file.slice(start,start+packed),out=new Uint8Array(size)
 if(method===0){
  if(size!==packed)invalid()
  out.set(new Uint8Array(await part.arrayBuffer()))
 }else if(method===8){
  let stream
  try{stream=new DecompressionStream('deflate-raw')}catch{if(meter)throw Error('请在「文件」中解压并选择 electricity.json');throw Error('此系统请在「文件」里轻点 ZIP 解压，再导入 BoyaHome.html')}
  const reader=part.stream().pipeThrough(stream).getReader()
  let offset=0
  try{
   for(;;){
    const {done,value}=await reader.read()
    if(done)break
    if(offset+value.length>size){await reader.cancel();invalid()}
    out.set(value,offset);offset+=value.length
   }
  }catch{invalid()}
  if(offset!==size)invalid()
 }else invalid()
 let crc=-1
 for(const byte of out){crc^=byte;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
 if(((~crc)>>>0)!==u32(entry+16))invalid()
 if(meter)return new File([out],'electricity.json',{type:'application/json'})
 return new File([out],'BoyaHome.html',{type:'text/html'})
}
function archiveURL(page){
 const repo=page.slice(0,2048).match(/<meta name="model-repository" content="([a-zA-Z0-9-]+\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)">/)?.[1]
 return repo?'https://github.com/'+repo+'/archive/refs/heads/main.zip':null
}
async function openModel(file,known,pack){
 const buffer=file instanceof ArrayBuffer?file:await file.arrayBuffer()
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),v=>v.toString(16).padStart(2,'0')).join('')
 if(known&&known!==digest)throw Error('本机文件已变化，请重新选择可信的离线副本。')
 const state=await local('state')
 let page=new TextDecoder().decode(buffer)
 if(!page.includes('function startPad()')||!page.includes('function importData(a)')||!page.includes('const hostBridge=')||!page.includes("connect-src 'none'")||!page.includes('startPad();draw();'))throw Error('请选择兼容的离线 HTML 文件，请勿选择布局 JSON 或下载说明页。')
 if(frame&&!known)return swapModel({bytes:buffer,digest})
 if(!known&&!window.confirm('只打开你信任的离线模型。文件包含本地运行的脚本，确认这是你自己的离线版吗？'))return
 const bridge="const hostBridge={postMessage:m=>parent.postMessage(m,'*')};window.addEventListener('message',e=>{if(e.source!==parent)return;if(e.data==='save-now')writeSnapshot();else if(e.data==='model-backup')parent.postMessage({kind:'modelBackup',text:JSON.stringify(data())},'*');else if(typeof e.data?.saved==='boolean')window.boyaSaved(e.data.saved)})"
 page=page.replace(/^const hostBridge=.*$/m,()=>bridge)
 .replace('<span>本机离线版 · 设备模拟</span>', '<button onclick="parent.postMessage({kind:&quot;check&quot;},&quot;*&quot;)">检查更新 · '+version+'</button>')
 .replace('startPad();draw();',()=> 'window.__boyaState='+JSON.stringify(state||'').replaceAll('<','\\u003c')+';startPad();draw();parent.postMessage({kind:"ready"},"*");')
 .replace('</script></html>',()=> '\n'+window.roomControls+'\n</script></html>')
 if(!window.roomControls||!page.includes('kind:"ready"'))throw Error('程序加载失败，请重新打开。')
 if(!known||!(file instanceof ArrayBuffer))await local('model',{bytes:buffer,digest})
 navigator.storage?.persist?.().catch(()=>{})
 frame=document.createElement('iframe');frame.title='3D 空间';frame.setAttribute('sandbox','allow-scripts allow-downloads')
 frame.srcdoc=dashboardPage(page);makeBoard(frame,archiveURL(page),pack)
 setTimeout(()=>{if(!shown)local('lastModel').then(v=>v?msg('模型未启动，可恢复上次备份',restoreModel,'恢复旧版'):msg('模型未能启动，请检查 WebGL 后重试',()=>location.reload(),'重载'))},12000)
}
el('pick').accept='.zip,application/zip,application/x-zip-compressed,.html,text/html'
el('install').textContent='首次选择一次模型 ZIP 或 HTML。请始终从同一个主屏幕图标进入，后续自动载入。'
el('pick').onchange=async e=>{
 const file=e.target.files[0];if(!file)return
 try{await openModel(await readModelFile(file),undefined,file)}
 catch(err){msg(err.message)}e.target.value=''
}
async function resumeHome(){
 const intro=el('intro'),pick=el('pick')
 intro.hidden=true;pick.disabled=true
 try{
  const entry=await local('model')
  if(entry){
   if(!entry.digest)throw Error('模型校验记录缺失')
   await openModel(entry.bytes||entry.file,entry.digest)
  }
 }catch(err){msg('无法打开本地模型 · '+err.message)}
 finally{pick.disabled=false;if(!frame)intro.hidden=false;else setTimeout(()=>{if(!shown)intro.hidden=false},12000)}
}
function runFeedCheck(){
 const panel=document.createElement('dialog')
 panel.style.cssText='padding:0;width:min(94vw,780px);max-height:94dvh;border:0;border-radius:26px;background:#101822;color:white'
 const close=document.createElement('button')
 close.textContent=frame?'返回我的家':'关闭测试'
 close.style.margin='10px 16px'
 close.onclick=()=>panel.close()
 const view=document.createElement('iframe')
 view.setAttribute('sandbox','allow-scripts')
 view.title='独立用电测试'
 view.style.cssText='border:0;width:100%;height:min(70dvh,590px);display:block'
 view.src='./checks/index.html'
 panel.append(close,view);document.body.append(panel)
 panel.onclose=()=>panel.remove()
 panel.showModal()
}
const trial=document.createElement('button')
trial.textContent='仅测试用电 · 无需模型'
trial.onclick=runFeedCheck
el('choosePane').append(trial)
resumeHome().finally(()=>{if(new URLSearchParams(location.search).get('test')==='1')runFeedCheck()})

const boardCSS="\n*{box-sizing:border-box}body.dashboard{display:block;margin:0;background:#0e1117;color:#eef1f6;font:14px/1.5 system-ui,-apple-system,\"Microsoft YaHei\",sans-serif;color-scheme:dark;--gold:#f5cf8c;--muted:#939fb0;--line:#ffffff12;--bg:#191e27;--panel:#222936;-webkit-tap-highlight-color:transparent}\n#board{max-width:1550px;margin:auto;padding:max(18px,env(safe-area-inset-top)) max(24px,env(safe-area-inset-right)) max(30px,env(safe-area-inset-bottom)) max(24px,env(safe-area-inset-left))}\n#board :is(h1,h2,h3,p){margin:0}#board button,dialog button{display:inline-flex;align-items:center;justify-content:center;gap:7px;border-radius:12px;margin:0;background:var(--panel);color:#dfe5ee;font-size:14px;padding:9px 14px;cursor:pointer;touch-action:manipulation;min-height:44px;border:1px solid var(--line)}\n#board button:hover,dialog button:hover{background:#343e50}\n#board button.active,#board button.on,dialog button.primary{background:#f3ce92;color:#231d15}\n#board button:active{transform:scale(.97)}\n#board svg,dialog svg{width:20px;height:20px;stroke:currentColor;fill:none;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}\n#board :is(.row,.bar),dialog .row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}\n#board .bar,dialog .row{justify-content:space-between}\n#board header{padding-bottom:18px}\n#board .badge{background:#253044;border-radius:14px;width:44px;height:44px;display:grid;place-items:center;color:var(--gold)}\n#board .badge svg{width:25px;height:25px}\n#board h1{font-size:19px;font-weight:600}\n#board h2,dialog h2{font-size:16px;letter-spacing:.4px;font-weight:600;display:flex;align-items:center;gap:8px}\n#board small,dialog small{font-size:12px;color:var(--muted);line-height:1.6}\n#board .gold,#board h2 svg{color:var(--gold)}\n#board .primaryArea{display:grid;grid-template-columns:clamp(215px,22vw,285px) 1fr;gap:18px}\n#board article,dialog{background:var(--bg);border:1px solid var(--line);border-radius:22px;padding:20px}\n#board aside{display:flex;flex-direction:column;gap:14px}\n#board .time{font-size:clamp(48px,5.4vw,80px);line-height:1.08;letter-spacing:-2px;font-weight:300;font-variant-numeric:tabular-nums}\n#board .weather{display:flex;gap:9px;align-items:center;margin-top:18px}\n#board .weather svg{color:var(--gold);width:28px;height:28px}\n#board .env{display:grid;grid-template-columns:1fr 1fr;margin-top:18px;border-top:1px solid var(--line);padding-top:15px}\n#board .env div+div{border-left:1px solid var(--line);padding-left:14px}\n#board strong{display:block;font-weight:510;font-size:24px;line-height:1.6;font-variant-numeric:tabular-nums}\n#board .scenes{flex:1;display:flex;flex-direction:column}\n#scenegrid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:14px;flex:1}\n#scenegrid button{flex-direction:column;min-height:61px;font-size:13px;gap:4px;padding:8px}\n#board .map{padding:0;overflow:hidden;display:flex;min-width:0;flex-direction:column;background:radial-gradient(ellipse at 54% 54%,#2a394f 0%,#151e2d 62%,#131b29)}\n#board .map>.bar{padding:15px 18px}\n#board #viewer{position:relative;flex:1;min-height:380px;overflow:hidden}\n#viewer iframe{position:absolute;inset:0;width:100%;height:100%;background:transparent}\n#board .map .foot{padding:9px 15px 12px;gap:8px}\n#board .pills{gap:2px;padding:3px;border-radius:14px;background:#0e1621;border:1px solid var(--line)}\n#board .pills button{padding:7px 14px;min-height:38px;border:0;background:transparent;font-size:13px}\n#board .pills button.active{background:#36445a;color:#ffe0a1}\n#board .pills button svg{width:16px;height:16px}\n#board .devices{display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;margin:18px 0}\n#board .devices article{min-width:0}\n#board .devices button{justify-content:space-between;text-align:left;width:100%;background:transparent;border:0;padding:8px 0;border-radius:0;border-bottom:1px solid var(--line);font-size:13px}\n#board .devices button:hover{background:#ffffff06}\n#board .devices button:last-child{border-bottom:none}\n#board .devices h2{margin-bottom:10px}\n#board .devices span{color:var(--muted);font-size:12px}\n#board .devices span.lit{color:var(--gold)}\n#board .metrics{display:grid;grid-template-columns:repeat(4,1fr);margin:22px 0 14px}\n#board .metrics>div{padding-left:18px;border-left:1px solid var(--line)}\n#board .metrics>div:first-child{border:none;padding:0}\n#board .metrics strong{font-size:26px}\n#board .trend{overflow:auto;margin-top:15px;background:#141922;border-radius:16px}\n#board .trend svg{display:block;width:100%;height:auto;stroke:none;fill:#9facbd;font-size:12px}\n#board .empty{display:grid;place-content:center;text-align:center;min-height:144px;padding:18px;gap:6px}\n#board .empty svg{width:32px;color:#93b9e6;height:32px;margin:0 auto 5px;stroke:currentColor;fill:none}\n#board footer{padding:18px 0 0}\n#board .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--gold);margin-right:6px}\nbody.expanded{overflow:hidden}body.expanded #board #viewer{position:fixed;inset:0;z-index:12;background:#142339;border-radius:0}\n#alerts{z-index:40}\ndialog{width:min(490px,94vw);color:white;padding:23px;max-height:90dvh;overflow:auto}\ndialog::backdrop{background:#02060bbd;backdrop-filter:blur(6px)}\ndialog input,dialog textarea{width:100%;min-width:0;background:#101722;color:white;border:1px solid #445066;border-radius:10px;padding:10px;font:16px system-ui;margin-top:5px}\ndialog label{display:block;background:none;color:#bcc8d9;padding:0;font-size:13px;font-weight:400;margin:12px 0}\ndialog .fields{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}\ndialog #err{color:#ffbea3}\n@media(min-width:1200px){#board #viewer{min-height:485px}}\n@media(max-width:1000px){#board{padding:16px}#board .primaryArea{grid-template-columns:195px 1fr;gap:12px}#board article{padding:14px}#board .devices{gap:10px}#board .map>.bar{padding:11px 12px}#board .pills button{padding:7px 9px}#board #viewer{min-height:325px}}\n@media(orientation:portrait),(max-width:760px){#board .primaryArea{grid-template-columns:1fr}#board aside{display:grid;grid-template-columns:1fr 1.35fr}#scenegrid{grid-template-columns:repeat(3,1fr)}#board #viewer{min-height:52vw}#board .env{margin-top:10px;padding-top:9px}#board .weather{margin-top:8px}#board .time{font-size:42px}}\n@media(max-width:690px){#board{padding:12px}#board aside,#board .devices{grid-template-columns:1fr}#board .primaryArea{display:flex;flex-direction:column}#board aside{display:contents}#board .clockCard{order:-1;display:grid;grid-template-columns:1fr 1fr;gap:6px}#board .env{border:0;margin:0;padding:0;grid-column:2;grid-row:1/3}#board .map{order:0}#board .scenes{order:1}#board .map .foot small{display:none}#board .map .foot{justify-content:center}#board .map h2{font-size:14px}#board .metrics{grid-template-columns:1fr 1fr;row-gap:15px}#board .metrics>div:nth-child(3){border:0;padding:0}#board #viewer{min-height:330px}#board .brandSub,#board #countText{display:none}#board button{padding:7px 9px;font-size:13px}#board .pills button{font-size:12px;padding:6px 7px}#board .time{font-size:36px}}\n\nbody.dashboard{background:radial-gradient(ellipse at 60% 45%,#28394f 0%,#131e2e 53%,#090f19 100%);overflow:hidden;overscroll-behavior:none}\n#board{--glass:#273548a6;--pad:clamp(16px,2.6vw,42px);--bottom:max(14px,env(safe-area-inset-bottom));position:fixed;inset:0;padding:0;max-width:none;user-select:none;-webkit-user-select:none}\n#board header{position:absolute;inset:max(14px,env(safe-area-inset-top)) var(--pad) auto;padding:0}\n#board header img{width:46px}\n#board h1{font-size:21px;letter-spacing:.5px}\n#board button{background:var(--glass);border-radius:16px}\n#board .pills{border-radius:20px;background:#0e162280}\n#board .pills button{min-height:44px;border-radius:16px}\n#board #stage,#board #sheet{position:absolute;inset:calc(max(14px,env(safe-area-inset-top)) + 64px) var(--pad) calc(78px + var(--bottom))}\n#board #stage{display:flex;align-items:stretch;gap:12px}\n#stage aside{width:clamp(180px,18vw,260px);justify-content:center;gap:30px;overflow:auto;scrollbar-width:none}\n#board .time{font-size:clamp(48px,5.7vw,77px);letter-spacing:-2px;font-weight:280}\n#timebox{padding-left:5px}\n#board #today{font-size:15px;color:#c4ccda}\n#board #scenegrid{flex:none;margin:0;gap:10px}\n#board #scenegrid button{min-height:clamp(72px,10vh,104px);border-radius:20px;gap:6px;background:linear-gradient(140deg,#ffffff13,#ffffff07);color:#d9e1ed}\n#board #scenegrid button.active,#board #lightgrid button.on{color:#ffe0a2;background:#ffcc7930;border-color:#ffcd7540}\n#board #scenegrid svg{width:23px;height:23px}\n#board #viewer{min-height:0;min-width:0;flex:1;position:relative}\nbody.expanded #board #viewer{position:fixed;inset:0}\n#board nav{position:absolute;bottom:var(--bottom);left:50%;transform:translateX(-50%);display:flex;gap:5px;padding:5px;border:1px solid #ffffff1a;border-radius:32px;background:#1a2535ec;box-shadow:0 8px 35px #0004;max-width:96%}\n#board nav button{background:none;border:0;border-radius:26px;white-space:nowrap;color:#afbbcd;min-height:50px;min-width:clamp(72px,10vw,138px);padding:8px 12px;font-size:15px}\n#board nav button[aria-current=page]{background:#354358;color:#ffe0a4}\n#board #sheet{overflow:auto;overscroll-behavior:contain;scrollbar-width:none}\n#sheet>div{margin:auto;max-width:1160px;padding:14px 0 25px}\n#sheet #settingsPage{max-width:740px}\n#sheet article{background:#1e2a3be6;border-radius:24px;padding:22px}\n#settingsPage article+article{margin-top:16px}\n#settingsPage article>.bar{padding:16px 0;border-top:1px solid var(--line);font-size:16px}\n#settingsPage h2{margin-bottom:16px}\n#board .devices button{min-height:55px;font-size:15px}\n#board .devices span,#board #sheet small{font-size:14px}\n#lightgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:18px}\n#board #lightgrid button{min-height:64px}\n#board #chart{background:#121c2a}\n#board .empty{min-height:32vh}\n#board #record{background:#f6d493;color:#322311}\n@media(orientation:portrait),(max-width:740px){\n #board #stage{flex-direction:column-reverse;gap:6px}\n #board #stage aside{width:100%;display:flex;flex-direction:row;align-items:center;justify-content:center;gap:18px}\n #board #scenegrid{grid-template-columns:repeat(6,1fr);flex:1;max-width:740px}\n #board #scenegrid button{padding:6px;min-height:74px}\n #board .time{font-size:44px}\n #board #today{font-size:12px}\n #board .devices{grid-template-columns:1fr 1fr}\n #board .devices article:last-child{grid-column:1/-1}\n}\n@media(max-height:580px) and (orientation:landscape){\n #timebox{display:none}\n #board #scenegrid button{min-height:50px;flex-direction:row;padding:4px}\n #board #stage aside{width:175px;justify-content:safe center}\n}\n@media(max-width:660px){\n #board header img,#timebox,#board #countText{display:none}\n #board #scenegrid{gap:4px}\n #board #scenegrid button{border-radius:14px;font-size:12px}\n #board .devices{grid-template-columns:1fr}\n #board .pills button{padding:6px}\n #board nav button{min-width:62px;flex-direction:column;font-size:11px;gap:2px}\n #board #viewButtons{gap:4px}\n #board h1{font-size:16px}\n #board #sheet article{padding:15px}\n}\n"


// One lens per exclusive selection. Animate in container coordinates, even on rapid retargets.
function lensTrack(group,{drag=false,prior=null}={}){
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 group.classList.add('lens-track')
 const glass=document.createElement('i')
 glass.className='lens'
 glass.setAttribute('aria-hidden','true')
 group.append(glass)
 let current=null,position=prior,animation=null,gesture=null,block=false
 const point=(x,y,sx=1,sy=1)=>'translate3d('+x+'px,'+y+'px,0) scale('+sx+','+sy+')'
 function freeze(){
  if(!animation)return
  const m=new DOMMatrixReadOnly(getComputedStyle(glass).transform)
  position={...position,x:m.e,y:m.f,sx:m.a,sy:m.d}
  animation.cancel();animation=null;group.classList.remove('in-flight')
 }
 function move(target,animate=true){
  if(gesture||!group.offsetWidth)return
  if(!target){
   freeze();position=null;glass.style.opacity=0;return
  }
  const x=target.offsetLeft,y=target.offsetTop,w=target.offsetWidth,h=target.offsetHeight
  if(!w||!h)return
  if(glass.style.opacity==='1'&&position&&x===position.x&&y===position.y&&w===position.w&&h===position.h&&!position.sx)return
  freeze()
  const start=position
  position={x,y,w,h}
  Object.assign(glass.style,{width:w+'px',height:h+'px',opacity:'1',transform:point(x,y)})
  if(!animate||reduced.matches||!glass.animate)return
  const source=start||{x,y,w,h,sx:.42,sy:.55}
  const ox=source.x+(source.w-w)/2,oy=source.y+(source.h-h)/2
  const dx=x-ox,dy=y-oy,travel=Math.hypot(dx,dy)
  const u=dx/(travel||1),v=dy/(travel||1),kick=Math.min(travel*.048,6)
  const at=(t,sx,sy)=>point(ox+t*dx,oy+t*dy,sx,sy)
  // Gather into a smaller droplet on long hops, then spread across the destination.
  const bead=Math.min(w,h)*.93
  const keys=travel>1?[
    {transform:at(0,(source.sx||1)*source.w/w,(source.sy||1)*source.h/h),offset:0,easing:'cubic-bezier(.32,0,.64,.48)'},
    {transform:at(.135,1+.10*u*u,1+.08*v*v),offset:.18,easing:'cubic-bezier(.33,.45,.62,1)'},
    {transform:at(.53,bead/w*(.82+.52*u*u),bead/h*(.82+.47*v*v)),offset:.37,easing:'cubic-bezier(.25,.4,.32,1)'},
    {transform:at(.93,1+.05*u*u,1+.05*v*v),offset:.58,easing:'ease-out'},
    {transform:point(x+kick*u,y+kick*v,.96+.08*v*v,.96+.08*u*u),offset:.7,easing:'ease-in-out'},
    {transform:point(x-u,y-v,1.018,1.018),offset:.87,easing:'ease-out'},
    {transform:point(x,y),offset:1}
  ]:[{transform:at(0,source.sx||.94,source.sy||.94)},{transform:at(1,1.05,1.05),offset:.63},{transform:point(x,y)}]
  group.classList.add('in-flight');const fx=animation=glass.animate(keys,{duration:travel>1?Math.min(480,355+travel*.36):290,id:'lens-travel'})
  fx.onfinish=()=>{if(animation===fx){animation=null;group.classList.remove('in-flight')}}
 }
 function select(target,animate=true){
  current=target
  move(target,animate)
 }
 const ro=new ResizeObserver(()=>move(current,false))
 ro.observe(group)
 if(drag){
  group.classList.add('scrub')
  const nearest=x=>Array.from(group.querySelectorAll('button')).reduce((p,b)=>Math.abs(x-b.offsetLeft-b.offsetWidth/2)<Math.abs(x-p.offsetLeft-p.offsetWidth/2)?b:p)
  group.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||!position||!current)return
   block=false
   gesture={id:e.pointerId,start:e.clientX,active:false}
  })
  group.addEventListener('pointermove',e=>{
   if(!gesture||e.pointerId!==gesture.id)return
   if(!gesture.active&&Math.abs(e.clientX-gesture.start)<6)return
   if(!gesture.active){if(e.isTrusted)group.setPointerCapture(e.pointerId);gesture.active=true;freeze();group.classList.add('scrubbing')}
   const x=e.clientX-group.getBoundingClientRect().left-group.clientLeft
   const target=nearest(x)
   gesture.target=target
   const w=position.w
   position.x=Math.max(2,Math.min(group.clientWidth-w-2,x-w/2))
   position.sx=reduced.matches?1:1.055;position.sy=reduced.matches?1:1.06
   glass.style.transform=point(position.x,position.y,position.sx,position.sy)
  })
  function end(e){
   if(!gesture||e.pointerId!==gesture.id||(e.type==='lostpointercapture'&&e.target!==group))return
   const g=gesture;gesture=null;group.classList.remove('scrubbing')
   if(g.active){
    block=true
    if(e.type==='pointerup'&&g.target!==current){g.target.click();if(group.contains(g.target))move(g.target)}
    else move(current)
   }
  }
  for(const event of ['pointerup','pointercancel','lostpointercapture'])group.addEventListener(event,end)
  group.addEventListener('pointerleave',e=>{if(gesture&&!gesture.active)end(e)})
  group.addEventListener('click',e=>{if(block&&e.isTrusted&&e.detail){e.preventDefault();e.stopImmediatePropagation();block=false}},true)
 }
 return {select,read:()=>{if(glass.isConnected)freeze();return position},disconnect:()=>{ro.disconnect();animation?.cancel();glass.remove()}}
}

const surfaceCSS=":root{--ambient:url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201440%201000%22%20preserveAspectRatio%3D%22none%22%3E%3Cdefs%3E%20%3ClinearGradient%20id%3D%22black%22%20x1%3D%22.3%22%20y1%3D%220%22%20x2%3D%22.53%22%20y2%3D%221%22%3E%3Cstop%20stop-color%3D%22%23080b0f%22%2F%3E%3Cstop%20offset%3D%22.5%22%20stop-color%3D%22%2315191e%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%2306080b%22%2F%3E%3C%2FlinearGradient%3E%20%3CradialGradient%20id%3D%22sheen%22%3E%3Cstop%20stop-color%3D%22%237b8c99%22%2F%3E%3Cstop%20offset%3D%22.52%22%20stop-color%3D%22%233d4957%22%20stop-opacity%3D%22.67%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23242934%22%20stop-opacity%3D%220%22%2F%3E%3C%2FradialGradient%3E%20%3CradialGradient%20id%3D%22light%22%3E%3Cstop%20stop-color%3D%22%23b1b4b8%22%2F%3E%3Cstop%20offset%3D%22.36%22%20stop-color%3D%22%236c737e%22%20stop-opacity%3D%22.72%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23383c44%22%20stop-opacity%3D%220%22%2F%3E%3C%2FradialGradient%3E%20%3ClinearGradient%20id%3D%22rise%22%20x1%3D%220%22%20y1%3D%22.55%22%20x2%3D%22.88%22%20y2%3D%22.13%22%3E%3Cstop%20stop-color%3D%22%230a0e12%22%2F%3E%3Cstop%20offset%3D%22.42%22%20stop-color%3D%22%230a0e13%22%2F%3E%3Cstop%20offset%3D%22.7%22%20stop-color%3D%22%231a2129%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%2355636d%22%2F%3E%3C%2FlinearGradient%3E%20%3ClinearGradient%20id%3D%22edge%22%20x1%3D%22.1%22%20y1%3D%22.65%22%20x2%3D%221%22%20y2%3D%22.3%22%3E%3Cstop%20stop-color%3D%22%23d1e1f4%22%20stop-opacity%3D%22.04%22%2F%3E%3Cstop%20offset%3D%22.45%22%20stop-color%3D%22%23cdd6e2%22%20stop-opacity%3D%22.3%22%2F%3E%3Cstop%20offset%3D%22.68%22%20stop-color%3D%22%23848d9a%22%20stop-opacity%3D%22.03%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23b0c1d9%22%20stop-opacity%3D%22.4%22%2F%3E%3C%2FlinearGradient%3E%20%3CradialGradient%20id%3D%22shade%22%3E%3Cstop%20stop-color%3D%22%23080c10%22%2F%3E%3Cstop%20offset%3D%22.65%22%20stop-color%3D%22%230c1015%22%20stop-opacity%3D%22.77%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%230a0e13%22%20stop-opacity%3D%220%22%2F%3E%3C%2FradialGradient%3E%20%3ClinearGradient%20id%3D%22wing%22%20x1%3D%22.34%22%20y1%3D%220%22%20x2%3D%22.59%22%20y2%3D%22.92%22%3E%3Cstop%20stop-color%3D%22%23080c10%22%2F%3E%3Cstop%20offset%3D%22.42%22%20stop-color%3D%22%2311161d%22%2F%3E%3Cstop%20offset%3D%22.79%22%20stop-color%3D%22%231e252d%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%233d4853%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Cpath%20fill%3D%22url(%23black)%22%20d%3D%22M0%200H1440V1000H0Z%22%2F%3E%3Cellipse%20fill%3D%22url(%23sheen)%22%20cx%3D%221147%22%20cy%3D%22-185%22%20rx%3D%22620%22%20ry%3D%22445%22%20opacity%3D%22.62%22%2F%3E%3Cellipse%20fill%3D%22url(%23light)%22%20cx%3D%2235%22%20cy%3D%22440%22%20rx%3D%22545%22%20ry%3D%22167%22%20transform%3D%22rotate(-44%2035%20440)%22%20opacity%3D%22.75%22%2F%3E%3Cpath%20d%3D%22M-20%20533C232%20453%20261%2051%20608%20-45H-50Z%22%20fill%3D%22url(%23rise)%22%2F%3E%3Cpath%20d%3D%22M-20%20533C232%20453%20261%2051%20608%20-45%22%20fill%3D%22none%22%20stroke%3D%22url(%23edge)%22%2F%3E%3Cellipse%20fill%3D%22url(%23shade)%22%20cx%3D%22490%22%20cy%3D%22181%22%20rx%3D%22430%22%20ry%3D%22500%22%2F%3E%3Cellipse%20fill%3D%22url(%23sheen)%22%20cx%3D%221319%22%20cy%3D%22621%22%20rx%3D%22650%22%20ry%3D%22176%22%20opacity%3D%22.67%22%20transform%3D%22rotate(-50%201319%20621)%22%2F%3E%3Cpath%20d%3D%22M292%201020C875%20751%201250%20943%201470%20297V1050Z%22%20fill%3D%22url(%23wing)%22%2F%3E%3Cpath%20d%3D%22M292%201020C875%20751%201250%20943%201470%20297%22%20stroke%3D%22url(%23edge)%22%20fill%3D%22none%22%2F%3E%3Cellipse%20fill%3D%22url(%23light)%22%20cx%3D%22720%22%20cy%3D%22965%22%20rx%3D%22441%22%20ry%3D%22124%22%20transform%3D%22rotate(-14%20720%20965)%22%20opacity%3D%22.5%22%2F%3E%3Cpath%20d%3D%22M608%201050C796%20835%201227%201044%201470%20594V1050Z%22%20fill%3D%22url(%23black)%22%20opacity%3D%22.77%22%2F%3E%3Cellipse%20fill%3D%22url(%23shade)%22%20cx%3D%22890%22%20cy%3D%22410%22%20rx%3D%22635%22%20ry%3D%22502%22%2F%3E%3C%2Fsvg%3E\");--grain:url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22150%22%20height%3D%22150%22%3E%3Cfilter%20id%3D%22grain%22%20color-interpolation-filters%3D%22sRGB%22%3E%3CfeTurbulence%20type%3D%22fractalNoise%22%20baseFrequency%3D%22.92%22%20numOctaves%3D%223%22%20stitchTiles%3D%22stitch%22%2F%3E%3CfeColorMatrix%20type%3D%22saturate%22%20values%3D%220%22%2F%3E%3C%2Ffilter%3E%3Cpath%20fill%3D%22white%22%20filter%3D%22url(%23grain)%22%20opacity%3D%22.061%22%20d%3D%22M0%200H150V150H0Z%22%2F%3E%3C%2Fsvg%3E\");--glaze:var(--grain),linear-gradient(133deg,#ffffff09 0%,#ecf9ff02 58%,#ffffff06 100%);}\n:root{--edge:inset 0 .8px .6px #ffffff22,inset .65px 0 1px #ffffff09,inset 0 -1px 1px #ffffff07,0 10px 26px #0001;--glass-color:#12141739;--frost:blur(30px) saturate(118%);--lens-ink:#fff;--lens-motion:cubic-bezier(.2,.8,.18,1)}\n.lens-track{isolation:isolate}\n.lens-track.scrub{touch-action:none}\n.lens-track>.lens{\n pointer-events:none;position:absolute;left:0;top:0;opacity:0;z-index:0;box-sizing:border-box;\n border-radius:999px;transform-origin:center;will-change:transform;\n background:linear-gradient(136deg,#ffffff13,transparent 68%,#ffffff0b),#edf4ff1c;\n box-shadow:inset .65px 1px .8px #ffffff21,inset -.5px -.8px 1px #ffffff13,0 2px 9px #05081112\n}\n.lens-track>.lens:before,.lens-track>.lens:after{content:\"\";position:absolute;inset:0;border-radius:inherit;pointer-events:none}\n.lens-track>.lens:before{\n background:linear-gradient(135deg,#fff8,transparent 18%,transparent 80%,#ffffff55);\n padding:1px;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude\n}\n.lens-track>.lens:after{opacity:0;background:radial-gradient(ellipse 54% 22% at 17% 0%,#ffffff5e,transparent 81%),radial-gradient(ellipse 36% 29% at 93% 97%,#efffff48,transparent 86%);box-shadow:inset 0 0 7px #ffffff24;transition:opacity .24s}\n.lens-track.in-flight>.lens:after,.lens-track.scrubbing>.lens:after{opacity:1}\n.lens-track.scrubbing>.lens{background-color:#d8f8ff38;box-shadow:inset 0 0 5px #ffffff32,0 4px 22px #050c1938}\n.lens-track>button{position:relative;z-index:1;touch-action:inherit}\n@media(prefers-reduced-transparency:reduce){:root{--glass-color:#17191d;--frost:none}}\n"
const skin=document.createElement("style");skin.textContent=surfaceCSS+"\nbody.dashboard,body:not(.dashboard){background:#14232d var(--ambient) center/100% 100% no-repeat}\nbody:not(.dashboard){background-size:cover;background-attachment:fixed}\nbody.dashboard{--muted:#d1dce1;--line:#e0edff26;--gold:#ffe0ac}\n#board{--bottom:max(18px,env(safe-area-inset-bottom));--glass:#f0f9ff10;isolation:isolate}\n#board header{top:max(20px,env(safe-area-inset-top))}\n#board header img{border-radius:16px;box-shadow:var(--edge);border:1px solid #ffffff28}\n#board h1{font-size:22px;letter-spacing:1px}\n#board .dot{box-shadow:0 0 10px #ffdc9488}\n#board nav,#board #viewButtons .pills,#board #viewButtons>button,#stage aside,#sheet article,dialog,#alerts,#intro section{\n background:var(--glaze),var(--glass-color);\n -webkit-backdrop-filter:var(--frost);backdrop-filter:var(--frost);\n border:1px solid #e0eeff38;border-top-color:#ffffff60;border-left-color:#ffffff41;\n box-shadow:var(--edge)\n}\n#board #viewButtons{gap:9px}\n#board #viewButtons .pills,#board #energyPage .pills,#launchModes{position:relative;padding:5px;gap:1px;flex-wrap:nowrap;border-radius:29px}\n#board #energyPage .pills{background:#0818204a}\n#board #viewButtons .pills button,#board #energyPage .pills button{background:transparent;padding:7px 17px;min-height:44px;border-radius:25px;font-size:14px}\n#board #viewButtons>button{width:51px;height:51px;padding:0;border-radius:50%}\n#board #viewButtons>button.active{color:#ffe5b6;background-color:#ffe4aa30}\n#board #viewButtons>button svg{width:21px;height:21px}\n#board #viewButtons>button[aria-pressed=true] svg{opacity:.82}\n#board .pills button.active,#board nav button[aria-current=page],#launchModes button[aria-pressed=true]{color:var(--lens-ink);background:transparent;font-weight:600;text-shadow:0 1px 6px #0004}\n#board nav{padding:6px;gap:0;display:grid;grid-template-columns:repeat(4,1fr);width:clamp(336px,46vw,572px);border-radius:40px;box-shadow:var(--edge),0 10px 30px #060e1a24}\n#board nav button{min-width:0;color:#ecf4f7;min-height:52px;gap:9px;font-size:15px;touch-action:none}\n#board nav button svg{width:21px;height:21px;transition:transform .4s var(--lens-motion)}\n#board nav button[aria-current=page] svg{transform:scale(1.09)}\n#board #stage,#board #sheet{top:calc(max(20px,env(safe-area-inset-top)) + 63px)}\n#stage aside{position:relative;align-self:center;width:clamp(211px,20vw,285px);max-height:100%;padding:clamp(13px,1.3vw,21px);gap:20px;justify-content:safe center;border-radius:36px;--glass-color:#1023283d;--frost:blur(35px) saturate(136%) brightness(.85)}\n#board #timebox{padding:7px 0 19px 6px;border-bottom:1px solid #ffffff27}\n#board .time{font-size:clamp(50px,5.35vw,73px);font-weight:270;letter-spacing:-2.4px;color:#fff;margin-bottom:7px}\n#board #today{font-size:14px;color:#ebf1f2}\n#board #scenegrid{position:relative;gap:9px}\n#board #scenegrid button{background:linear-gradient(145deg,#ffffff0c,transparent),#ffffff09;box-shadow:inset 0 1px 1px #ffffff12;border:1px solid #ffffff19;min-height:clamp(64px,10vh,100px);font-size:14px;color:#fff;border-radius:23px}\n#board #scenegrid button.active{background:transparent;box-shadow:none;border-color:transparent;color:#fff1d3}\n#board #scenegrid .lens{border-radius:23px;background-color:#ffcc711c}\n#board #lightgrid button.on{background:linear-gradient(145deg,#fff2cf30,transparent),#f2c58228;box-shadow:inset 0 1px 1px #fff4cd42,0 5px 18px #feb35112;color:#ffe2a7;border-color:#ffe4b44d}\n#board #scenegrid .active svg,#lightgrid button.on svg{filter:drop-shadow(0 0 6px #ffbc6470)}\n#board #viewer iframe{border-radius:20px}\n.expanded #board #viewer iframe{border-radius:0}\n#sheet article{border-radius:28px;--glass-color:#0a1d2c66}\n#board #chart{background:#08152855;border:1px solid #d7edff12}\n#board #sheet .devices button{padding:8px 10px;border-radius:12px;border:0;margin:4px 0;background-color:#ffffff0d}\n#board #sheet .devices span.lit{color:#ffe0a0}\n#board #lightgrid button{border-radius:18px}\n#board #sheet button:not(.active,.on,#record){color:#f5f9fc}\n#board button,dialog button,#intro button{transition:transform .28s var(--lens-motion),background-color .3s,color .24s,border-color .25s,box-shadow .3s}\n#board button:active,dialog button:active,#intro button:active{transform:scale(.93);transition-duration:90ms}\n#board button:focus-visible,#intro button:focus-visible{outline:2px solid #ffdfa9;outline-offset:2px}\n#board .lens-track.scrub>button,#launchModes button{touch-action:none}\n#intro section,#alerts,dialog{--glass-color:#0c1b2859}\n#intro section{border-radius:37px}\n#intro h2{font-size:23px;margin-bottom:10px}\n#intro small,#intro p,#intro details{color:#dee9ea}\n#intro #status{color:#c6ffeb;margin:14px 0}\n#launchModes{display:flex;background:#03162538;margin-bottom:24px;box-shadow:inset 0 1px 4px #09131a21;border:1px solid #ffffff20}\n#launchModes button{flex:1;font-size:15px;margin:0;background:transparent;white-space:nowrap;border-radius:24px;padding:0 5px;color:#dae4e9}\n#intro #choosePane,#intro #stepsPane{min-height:174px}\n#intro #stepsPane ol{padding-left:22px;margin-bottom:0}\n#intro #stepsPane li{margin:6px 0;color:#f4f7fa}\n#intro #choosePane button{display:block;padding:0;margin:6px auto 0;background:none;text-align:center;font-size:14px}\n@media(hover:hover){#board #scenegrid button:hover,#board #sheet .devices button:hover{background-color:#ffffff1a}}\n@media(orientation:portrait),(max-width:740px){\n #board #stage aside{width:100%;padding:12px;border-radius:30px;gap:12px}\n #board #timebox{border:0;padding:0 6px}\n #board .time{font-size:39px}\n #board #today{font-size:12px}\n #board #sheet .devices button{min-height:49px;margin:2px 0}\n #board #sheet article{padding:18px}\n #board #lightgrid button{min-height:56px}\n #board #scenegrid button,#board #scenegrid .lens{border-radius:19px}\n}\n@media(max-height:620px) and (orientation:landscape){#timebox{display:none}#board #stage aside{gap:5px;padding:9px}#board #scenegrid button{min-height:48px}}\n@media(max-width:660px){\n #board h1{font-size:16px}#board #viewButtons{gap:5px}#board #viewButtons>button{width:44px;height:44px}\n #board #scenegrid button{font-size:12px;padding:3px}#board #stage aside{padding:7px}\n #board #viewButtons .pills{padding:3px}#board #viewButtons .pills button{font-size:12px;padding:6px 10px}\n #board #stage{gap:0}#board nav button{font-size:12px;gap:2px}#intro section{border-radius:27px}\n}\n@media(prefers-reduced-motion:no-preference){\n #board #stage:not([inert]) aside,dialog[open],#intro #choosePane,#intro #stepsPane{animation:rise .38s var(--lens-motion)}\n #board #scenegrid button.active svg,#lightgrid button.on svg{animation:pulse .42s var(--lens-motion)}\n @keyframes rise{from{opacity:0;transform:translateY(10px) scale(.985)}}\n @keyframes pulse{0%{transform:scale(.85)}55%{transform:scale(1.16)}100%{transform:scale(1)}}\n}\n@media(prefers-reduced-motion:reduce){#board *,dialog *,#intro *{transition:none!important;animation:none!important}}\n@media(prefers-reduced-transparency:reduce){#board nav,#board #stage aside,#sheet article,dialog,#intro section,#alerts{background:#182c36}}\n\n#board{--line:#ffffff11;--muted:#b6bcc3;--glass:#ffffff09;--gold:#f2d49d;--pad:clamp(20px,3.2vw,54px)}\n#board #stage{gap:6px}\n#board nav,#board #viewButtons .pills,#board #viewButtons>button,#board #stage aside,#sheet article,dialog,#alerts,#intro section{border:0;box-shadow:var(--edge);--glass-color:#1415194a}\n#board #viewButtons .pills,#board #viewButtons>button,#board nav{--glass-color:#24262a4f}\n#board header{top:max(23px,env(safe-area-inset-top))}\n#board header .brandmark{width:34px;height:38px;color:#eceef0;margin-right:3px;stroke-width:1.25}\n#board header h1{font-size:19px;font-weight:530;letter-spacing:.4px}\n#board header small{color:#a2a5ab;font-size:12px}\n#board header #countText{color:#b8bdc4}\n#board .dot{width:5px;height:5px;background:#f2d4a5}\n#board #viewButtons .pills{padding:4px}\n#board #viewButtons .pills button{min-width:65px;color:#b4bac2;font-weight:470;font-size:14px}\n#board #viewButtons .pills button.active{color:#fff;font-weight:540}\n#board #viewButtons>button{width:49px;height:49px}\n#board #viewButtons>button svg{width:19px;stroke-width:1.5}\n#board #viewButtons>button.active{color:#f9dcad;background-color:#ffffff24}\n#board #stage aside{--glass-color:#08090b46;--frost:blur(25px) saturate(112%);border-radius:34px;gap:18px;box-shadow:inset .6px .8px 1px #ffffff17,0 10px 50px #00000017}\n#board #timebox{padding:10px 0 21px 8px;border-bottom:1px solid #ffffff12}\n#board .time{font-weight:240;letter-spacing:-2px;font-size:clamp(46px,5.15vw,71px)}\n#board #today{color:#c0c4c9;font-size:13px;letter-spacing:.4px}\n#board #scenegrid{gap:5px}\n#board #scenegrid button,#board #scenegrid button:hover{background:none;color:#dde0e4;border:0;box-shadow:none;font-size:13px;gap:9px}\n#board #scenegrid svg{stroke-width:1.52;width:22px;height:22px}\n#board #scenegrid button.active{color:#fff}\n#board #scenegrid button.active svg{color:#ffe0a9;filter:none}\n#board #scenegrid .lens{background-color:#ffffff14}\n#board nav{width:clamp(348px,41vw,546px);padding:5px;--glass-color:#16171b52}\n#board nav button{color:#b8bec5;gap:8px;font-weight:420;font-size:14px}\n#board nav button[aria-current=page]{font-weight:530;color:#fff}\n#board nav button svg{stroke-width:1.55;width:20px;height:20px}\n#board #sheet .devices button{background:transparent;border-radius:0;border-bottom:1px solid #ffffff0c;margin:0;padding:8px 1px;font-size:14px}\n#board #sheet .devices button:last-child{border:0}\n#board #sheet .devices span{font-size:13px}\n#board #sheet article{--glass-color:#25283045}\n#board #sheet h2{font-weight:510}\n#board #sheet h2 svg{color:#c1c9cd}\n#board #lightgrid button{border:0;background:#fff1}\n#board #lightgrid button.on{background:#ffde9e1a;color:#ffde9e;box-shadow:none}\n#board #chart{background:#08090d33;border:0}\n#board #record,#intro label{background:#eff0f2;color:#0f1114;box-shadow:none;font-weight:550}\n#intro section,#alerts,dialog{--glass-color:#14151982}\n#launchModes{border:0;background:#00000029}\n#intro h2{font-weight:530}\n#intro p,#intro small,#intro details,#intro #status{color:#c4c8ce}\n@media(orientation:portrait),(max-width:740px){#board #stage aside{gap:12px;padding:11px;border-radius:28px}#board #timebox{border:none;padding:0 6px}#board .time{font-size:39px}#board #today{font-size:12px}}\n@media(max-width:660px){#board header .brandmark{display:none}#board{--pad:11px}#board #viewButtons .pills button{padding:5px;min-width:43px}#board h1{font-size:16px}#board #stage aside{padding:6px}#board #scenegrid button{font-size:12px}#board nav button{font-size:12px;gap:3px}#board #viewButtons{gap:4px}#board #viewButtons>button{width:44px;height:44px}}\n@media(prefers-reduced-transparency:reduce){#board nav,#board #stage aside,#sheet article,dialog,#intro section,#alerts{background:#191c21}}\n";document.head.append(skin)

 const mode=document.getElementById('launchModes')
 if(mode){
  const modes=lensTrack(mode,{drag:true})
  const tabs=mode.querySelectorAll('button')
  for(const [i,t] of tabs.entries())t.onclick=()=>{
   for(const b of tabs)b.setAttribute('aria-pressed',b===t)
   el('choosePane').hidden=!!i;el('stepsPane').hidden=!i
   modes.select(t)
  }
  modes.select(tabs[0],false)
 }

function insideBoard(){
 const panelRoot=document.getElementById('device')
 let tracks=[],owner
 function syncRows(){
  const prev=owner===picked?tracks.map(t=>t.read()):[]
  tracks.forEach(t=>t.disconnect())
  owner=picked;tracks=[]
  if(!picked||panelRoot.hidden)return
  for(const r of panelRoot.querySelectorAll('.row:not(.climate)')){
   const buttons=r.querySelectorAll('button')
   if(buttons.length<2||!r.querySelector('button.active'))continue
   const tr=lensTrack(r,{prior:prev[tracks.length]})
   tracks.push(tr)
   const refresh=(target)=>{buttons.forEach(btn=>btn.setAttribute('aria-pressed',target===btn));tr.select(target)}
   const checked=r.querySelector('button.active')
   refresh(checked)

  }
 }
 new MutationObserver(syncRows).observe(panelRoot,{childList:true,attributes:true,attributeFilter:['hidden']})
 panelRoot.addEventListener('input',()=>{
  const row=panelRoot.querySelector('.row.lens-track')
  if(owner?.type==='light'&&row&&tracks[0]){
   const a=row.querySelector('button.active');tracks[0].select(a)
   row.querySelectorAll('button').forEach(btn=>btn.setAttribute('aria-pressed',btn===a))
  }
 })
 const tray=document.getElementById('scenes')
 if(tray){
  const sceneLens=lensTrack(tray)
  const mark=()=>sceneLens.select(tray.querySelector('button.active'))
  new MutationObserver(mark).observe(tray,{subtree:true,attributes:true,attributeFilter:['class']})
  mark()
 }

 window.addEventListener('home:preview',e=>parent.postMessage({kind:'intent',payload:e.detail},'*'))

 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 // Expand light names only into unoccupied space. A pin never moves to make room for its text.
 const positionPins=layoutPins
 const pinStyles=document.createElement('style')
 pinStyles.textContent=`
 body.pad #labels button.pin.light.withName{display:flex;align-items:center;justify-content:center;gap:4px;width:var(--labelW);min-height:44px;padding:0;color:#f2f4f6;font:500 12px/1.1 system-ui,-apple-system,sans-serif;isolation:isolate}
 body.pad #labels button.pin.light.withName[hidden]{display:none}
 body.pad #labels .pin.light.withName::before{content:"";position:absolute;inset:7px 0;border-radius:18px;background:#0d1018bf;box-shadow:inset 0 1px .5px #ffffff27,0 3px 12px #0002;-webkit-backdrop-filter:blur(13px) saturate(140%);backdrop-filter:blur(13px) saturate(140%);z-index:-1}
 body.pad #labels .pin.light.withName::after{content:attr(data-lamp);pointer-events:none}
 body.pad #labels button.pin.light.withName.lit{color:#392912}
 body.pad #labels .pin.light.lit.withName::before{background:#ffe2a8ed;box-shadow:inset 0 1px 1px #fff6,0 2px 14px #c7863a44}
 body.pad #labels button.pin.light.withName svg{width:15px;height:15px;padding:0;background:none;color:inherit;box-shadow:none}
 @media(prefers-reduced-motion:no-preference){
 body.pad #labels .pin.light.withName::before{transition:background-color .23s,box-shadow .3s}
 body.pad #labels .pin.light.withName::after{animation:labelIn .19s ease-out}
 @keyframes labelIn{from{opacity:0;transform:translateX(-3px)}to{opacity:1;transform:none}}
 }`
 document.head.append(pinStyles)
 for(const l of lights){
  l.tag.dataset.lamp=l.name+'灯'
  l.tag.style.setProperty('--labelW',(40+l.tag.dataset.lamp.length*13)+'px')
 }
 let showNames=false
 layoutPins=function(){
  positionPins()
  showNames=Z>=(showNames?1.16:1.25)
  const rects=[]
  if(showNames){
   for(const d of [...allDevices,...names]){
    const b=d.tag
    if(b.hidden)continue
    const label=b.classList.contains('tag')
    rects.push({d,x:parseFloat(b.style.left),y:parseFloat(b.style.top),width:label?16+d.name.length*12:44,height:label?24:44})
   }
  }
  for(const l of lights){
   const r=rects.find(v=>v.d===l)
   const width=40+l.tag.dataset.lamp.length*13
   const ok=!!r&&r.x>=width/2+4&&r.x<=innerWidth-width/2-4&&!rects.some(v=>v!==r&&Math.abs(v.y-r.y)<(v.height+44)/2+2&&Math.abs(v.x-r.x)<(v.width+width)/2+4)
   l.tag.classList.toggle('withName',ok)
   if(ok)r.width=width
  }
 }

 // Only interpolate emitted light. Toggle state, scene selection and device intents stay immediate.
 const lightFades=new Map(),paintNow=paint
 paint=function(...args){
  const before=lights.map(l=>[l.light.intensity,l.glow.material.opacity])
  paintNow(...args)
  lightFades.clear()
  if(reduced.matches||document.hidden||focusMode||picked)return
  const time=performance.now()
  lights.forEach((l,i)=>{
   const [power,alpha]=before[i],target=l.light.intensity,opacity=l.glow.material.opacity
   if(power===target&&alpha===opacity)return
   lightFades.set(l,{power,alpha,target,opacity,time})
   l.light.intensity=power;l.glow.material.opacity=alpha;l.glow.visible=true
  })
 }
 function stepLight(now){
  if(!lightFades.size)return
  for(const [l,v] of lightFades){
   const t=focusMode||reduced.matches?1:Math.max(0,Math.min(1,(now-v.time)/260))
   const f=t*t*(3-2*t)
   l.light.intensity=v.power*(1-f)+v.target*f
   l.glow.material.opacity=v.alpha*(1-f)+v.opacity*f
   if(t===1){lightFades.delete(l);l.glow.visible=l.on&&!focusMode}
  }
  dirty=true
 }
 let glide=null
 function cameraTo(action){
  const src={A,E,Z,tx,tz,ty},scale=orthoScale
  action()
  if(reduced.matches||!Number.isFinite(scale)||!scale){glide=null;return}
  const dest={A,E,Z,tx,tz,ty}
  src.A=dest.A+Math.atan2(Math.sin(src.A-dest.A),Math.cos(src.A-dest.A))
  glide={src,dest,scale,start:performance.now(),mix:0}
  window.stepView(glide.start)
 }
 window.stepView=now=>{
  stepLight(now)
  if(!glide)return
  const {src,dest,start}=glide
  const p=Math.max(0,Math.min(1,(now-start)/530))
  const t=glide.mix=p*p*p*(10+p*(6*p-15))
  const lerp=k=>src[k]+(dest[k]-src[k])*t
  A=lerp('A');E=lerp('E');tx=lerp('tx');tz=lerp('tz');ty=lerp('ty')
  dirty=true
  if(p===1)glide=null
 }
 window.viewScale=goal=>{window.baseScale=goal/Z;return glide?glide.scale+(goal-glide.scale)*glide.mix:goal}
 function interruptView(){
  if(!glide)return
  if(glide.mix<1&&frame==='plan')frame='orbit'
  if(window.baseScale>0)Z=orthoScale/window.baseScale
  glide=null;dirty=true
 }
 for(const ev of ['pointerdown','wheel'])window.addEventListener(ev,interruptView,{capture:true,passive:true})
 const mini=()=>document.body.classList.contains('mini')
 const send=o=>parent.postMessage(o,'*')
 const back=document.createElement('button')
 back.className='returnHome';back.textContent='‹ 返回总览'
 back.style.cssText='position:fixed;top:calc(78px + env(safe-area-inset-top));left:14px;z-index:99;border-radius:20px;padding:10px 14px;background:#181b21a8;-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);color:white;min-height:44px'
 document.body.append(back)
 window.goWide=()=>{if(mini()){interruptView();document.body.classList.remove('mini');back.hidden=false;send({kind:'wide'});dirty=true}}
 function small(){
  document.body.classList.add('mini');back.hidden=true
  topView();showDevices=true;showTags=false;clean=false;view();dirty=true;send({kind:'back'})
 }
 back.onclick=()=>{if(editing)finishEdit();small()}
 small()
 let last=''
 function sync(){
  let info={kind:'board',mounts:typeof window.mountPlan==='function',plan:frame==='plan',clean,scenes:scenes.map(s=>s[0]),active:nowScene,
   zones:lights.map(l=>[l.name,l.on]),lamps:lights.filter(l=>l.on).length,total:lights.length,
   ac:acs.map(a=>[a.name,a.on?a.mode+' · '+a.temp+'°C':'已关闭',a.on]),
   curtain:curtains.map(c=>[c.name,c.layers.map(l=>Math.round(l.target*100)+'%').join(' / '),c.layers.some(l=>l.target>0)]),
   tv:[[tv.name,tv.on?'播放中 · 音量 '+tv.volume:'已关闭',tv.on]]}
  let str=JSON.stringify(info);if(last!==str){send(info);last=str}
 }
 window.addEventListener('message',e=>{
  if(e.source!==parent||!e.data?.cmd)return
  let {cmd,arg}=e.data
  if(cmd==='mounts'&&window.mountPlan){interruptView();const restore=mini();window.goWide();window.mountPlan(restore?()=>{document.body.classList.add('mini');back.hidden=true;send({kind:'back'});dirty=true}:undefined)}
  else if(cmd==='zone'&&lights[arg])setLamp(lights[arg],!lights[arg].on)
  else if(cmd==='scene')setScene(arg)
  else if(cmd==='plan')cameraTo(topView)
  else if(cmd==='iso')cameraTo(reset)
  else if(cmd==='clean')cleanMode()
  else if(['control','edit','tv','ac','curtain','wide'].includes(cmd)){window.goWide()
   if(cmd==='control')panel()
   if(cmd==='edit')editMode()
   if(cmd==='tv')showDevice(tv)
   if(cmd==='ac')showDevice(acs[arg])
   if(cmd==='curtain')showDevice(curtains[arg])
  }
  dirty=true;sync()
 })
 sync();setInterval(sync,600)
}
function dashboardPage(p){
 // v1.5 embedded an extra entry in its own control sheet. Leave the stored file intact.
 p=p.replace(/^const walkButton=document\.createElement\('button'\)\r?\nwalkButton\.textContent=[^\n]*\n\$\('side'\)\.append\(walkButton\)\r?$/m,'')
 return p.replace("function loop(now){","function loop(now){window.stepView?.(now);").replace("orthoScale=px*Z+","orthoScale=(window.viewScale?.(px*Z)??px*Z)+").replace('</style>',"body.pad:not(.mini){background:radial-gradient(ellipse at 15% 0%,#425976,#1a2c44 55%,#0f1929)!important}\nbody.pad :is(#device,#side,#nav,#scenes,#menu,#shortcuts,#editbar,#sky){background:linear-gradient(150deg,#edf6ff11,transparent 70%),#112039c9!important;-webkit-backdrop-filter:blur(22px) saturate(145%);backdrop-filter:blur(22px) saturate(145%);box-shadow:inset 0 1px 1px #ffffff24,0 18px 54px #06132640;border:1px solid #e0eeff2e}\nbody.pad #device,body.pad #side{border-radius:26px}\n@media(prefers-reduced-motion:no-preference){\nbody.pad :is(#device,#side,#sky,#editbar):not([hidden]){animation:unfold .34s cubic-bezier(.18,.85,.2,1)}\nbody.pad button,body.pad .pin svg{transition:background-color .22s,color .22s,box-shadow .3s,border-color .26s}\n@keyframes unfold{from{opacity:0;translate:0 13px;scale:.985}to{opacity:1;translate:0;scale:1}}\n}"+surfaceCSS+"\n body.pad:not(.mini){background:#15242f var(--ambient) center/100% 100% no-repeat!important}\n body.pad :is(#device,#side,#nav,#scenes,#menu,#shortcuts,#editbar,#sky){\n background:var(--glaze),#080a0e60!important;-webkit-backdrop-filter:var(--frost);backdrop-filter:var(--frost);box-shadow:var(--edge);border:1px solid #ffffff06}\n body.pad #device,body.pad #side{border-radius:29px;background:var(--glaze),#0c0d10a1!important}\n body.pad #device .row.lens-track{position:relative;isolation:isolate;gap:3px;padding:3px;background:#06070a38;border-radius:24px;border:0}\n body.pad #device .row.lens-track button,body.pad #scenes.lens-track button{background:transparent!important;border:0;box-shadow:none;border-radius:21px;padding:6px 3px}\n body.pad #scenes.lens-track button{padding:0 10px}\n body.pad #device .row.lens-track button.active,body.pad #scenes.lens-track button.active{color:#fff;font-weight:530}\n body.pad #device .row.lens-track .lens{background-color:#ffffff17}\n @media(max-width:700px){body.pad #scenes.lens-track button{padding:0 6px}}\n @media(prefers-reduced-transparency:reduce){body.pad :is(#device,#side,#nav,#scenes,#menu,#shortcuts,#editbar,#sky){background:#182933!important}}\n\nbody.pad #labels .pin svg{height:30px;width:30px;padding:6px;background:#0b0e14ad;border:0;box-shadow:0 2px 8px #0002,inset 0 1px .5px #ffffff20}\nbody.pad #labels .pin.lit svg{color:#ffedc6;background:#694623b8;box-shadow:0 1px 8px #ffdc8633,inset 0 1px 1px #ffffff29}\nbody.pad #labels .pin.ac.lit svg,body.pad #labels .pin.tv.lit svg{background:#184652d9}\nbody.pad #labels .pin.ac.warm.lit svg{background:#773f24cd}\nbody.pad #labels .pin svg,body.pad #nav button svg{stroke-width:1.6}body.pad header{background:#181b2180!important;border:0!important;box-shadow:var(--edge);-webkit-backdrop-filter:var(--frost);backdrop-filter:var(--frost)}\nbody.pad #nav button:active,body.pad #device button:active{scale:.96}\nbody.pad #stage canvas{filter:brightness(.92) contrast(1.055) saturate(.82)}\nbody.pad.mini #stage canvas{filter:brightness(.91) contrast(1.08) saturate(.83) drop-shadow(0 12px 12px #0004)}\n"+'body.mini #labels{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-height:none!important}body.mini{background:transparent!important}body.mini :is(header,#nav,#menu,#shortcuts,#hint,#offline,#corner,#orient,#scenes,#dineStart){display:none!important}</style>')
 .replaceAll('function showDevice(d,from=false){','function showDevice(d,from=false){window.goWide?.();')
 .replace('if(editing)btm=Math.max','if(document.body.classList.contains("mini")){top=10;btm=10}if(editing)btm=Math.max')
 .replace('let px=survey?', 'if(document.body.classList.contains("mini"))usable=w-15;let px=survey?')
 .replace('const visible=!editing','if(document.body.classList.contains("mini")){minY=24;maxY=innerHeight-24}const visible=!editing')
 .replace('</script></html>',()=>'\n;'+lensTrack.toString()+'\n;('+insideBoard.toString()+')()\n</script></html>')
}
const icon=n=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+[
'M3 10L12 3L21 10V21H15V14H9V21H3Z',
'M3 17L5 9Q6 6 9 8H15Q18 6 19 9L21 17Q21 21 17 17L15 15H9L7 17Q3 21 3 17M7 11H11M9 9V13M16 11H16.5',
'M3 5H21V19H3ZM10 9L15 12L10 15Z',
'M20 15A9 9 0 0 1 9 4A9 9 0 1 0 20 15Z',
'M16 16Q16 14 18 12A7 7 0 1 0 6 12Q8 14 8 16ZM9 19H15M10 22H14',
'M12 2V12M6 5A9 9 0 1 0 18 5',
'M2 4H22V14H2ZM5 11H19M7 17L6 20M12 17V21M17 17L18 20',
'M2 4H22M4 5V20H10L7 14Q12 11 11 5M20 5V20H14L17 14Q12 11 13 5',
'M14 2L4 14H11L10 22L20 9H13Z',
'M4 18H18A4 4 0 0 0 18 10A6 6 0 0 0 6 11A3.6 3.6 0 0 0 4 18',
'M3 16L10 9L14 13L21 5M3 21H21',
'M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15'
][n]+'"/></svg>'
function makeBoard(frame,downloadURL,pack){
 const style=document.createElement('style');style.textContent=boardCSS+'#board #viewButtons #mounts{font-size:14px;white-space:nowrap} @media(max-width:550px){#board #viewButtons #mounts{position:absolute;right:4px;top:54px;z-index:4}}';document.head.insertBefore(style,skin)
 document.body.classList.add('dashboard')
 const b=document.createElement('div');b.id='board'
 const ico=(path)=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>'
 const glyphs=[icon(0),ico('M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z'),icon(8),ico('M3 6H8M12 6H21M3 18H13M17 18H21M8 4H12V8H8ZM13 16H17V20H13Z')]
 const names=['全屋','设备','用电','设置']
 b.innerHTML='<header class="bar"><div class="row"><svg class="brandmark" viewBox="0 0 32 36" aria-hidden="true"><path d="M2 14 16 4l14 10v16H19V20h-6v10H2z"/><path d="m7 16 9-6 9 6" opacity=".45"/></svg><div><h1 id="pageTitle">我的家</h1><small><i class="dot"></i>本机模拟　<span id="countText"></span></small></div></div>'+
 '<div class="row" id="viewButtons"><button id="mounts" data-c="mounts" title="安装点位" aria-label="安装点位">点位</button><div class="row pills"><button id="iso" data-c="iso">立体</button><button id="plan" data-c="plan">俯视</button></div><button id="clean" data-c="clean" title="隐藏标记" aria-label="隐藏标记">'+ico('M2 12Q12 -2 22 12Q12 26 2 12ZM15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12M4 4L20 20')+'</button><button data-c="wide" aria-label="全屏">'+icon(11)+'</button></div></header>'+
 '<div id="stage"><aside><div id="timebox"><div class="time" id="clockTime"></div><small id="today"></small></div><div id="scenegrid"></div></aside><div id="viewer"></div></div>'+
 '<div id="sheet" hidden><div id="devicePage" hidden><div class="bar"><h2>房间与设备</h2><button data-c="control">全屋控制</button></div><div class="devices">'+['空调','窗帘开度','影音与照明'].map((s,i)=>'<article><h2>'+icon([6,7,2][i])+s+'</h2><div id="'+['ac','curtain','tv'][i]+'"></div></article>').join('')+'</div><article><h2>'+icon(4)+'分区照明</h2><div id="lightgrid"></div></article></div>'+
 '<div id="energyPage" hidden><article><div class="bar"><h2>'+icon(8)+'手动账本</h2><div class="row"><div class="row pills"><button id="week" class="active">7 天</button><button id="month">30 天</button></div><button id="record">录入账单</button></div></div><div class="bar" style="margin:14px 0"><div class="row"><button id="tryEnergy">同步测试</button><button id="gridOpen">导入网上国网</button><button id="gridLegacy" hidden>旧账本</button></div><small id="gridStatus"></small></div><div class="metrics" id="totals"></div><small id="source"></small><div class="trend" id="chart"></div></article></div>'+
 '<div id="settingsPage" hidden><article><h2>空间</h2><div class="bar"><div>本机模型<br><small id="modelEdition">选择 ZIP 或 HTML 文件，自动备份当前布局</small></div><div class="row"><button id="swapModel">更新模型</button><button id="prevModel" hidden>恢复上版</button></div></div><div class="bar"><div>家具布局<br><small>移动、旋转和调整尺寸</small></div><button data-c="edit">编辑家具</button></div><div class="bar"><div>布局备份<br><small>从全屋控制中导入或导出布局</small></div><button data-c="control">全屋控制</button></div></article>'+
 '<article><h2>连接与数据</h2><div class="bar">Home Assistant<small>未连接 · 仅本机模拟</small></div><div class="bar">网上国网<small id="gridConnection">未连接</small></div><div class="bar">天气与温湿度<small>未接入</small></div><small>户型和账单只保存在此设备。移除应用或清除数据前，请另存布局、原始模型和账单。</small></article>'+
 '<article class="bar"><small id="localstatus"></small><button id="upgradeCheck">检查更新</button></article></div></div>'+
 '<nav aria-label="主导航">'+names.map((n,i)=>'<button data-tab="'+i+'">'+glyphs[i]+n+'</button>').join('')+'</nav>'
 document.body.append(b)
 el("tryEnergy").onclick=runFeedCheck

 const navLens=lensTrack(b.querySelector('nav'),{drag:true})
 const viewLens=lensTrack(b.querySelector('#viewButtons .pills'),{drag:true})
 const sceneLens=lensTrack(el('scenegrid'))
 let previous=-1
 let supportsMounts=null
 function requestMounts(){
  if(supportsMounts===true){deviceAdapter.execute('mounts');return}
  if(supportsMounts===null){msg('正在读取模型，请稍后再试');return}
  tab(3)
  el('swapModel').focus({preventScroll:true})
  msg('当前户型文件不含安装点位。请选择新版模型 ZIP 或 HTML，原布局将自动备份。',()=>el('pick').click(),'选择新版模型')
  const later=document.createElement('button')
  later.textContent='稍后'
  later.onclick=()=>el('alerts').replaceChildren()
  el('alerts').append(later)
 }
 const motionOK=()=>!matchMedia('(prefers-reduced-motion: reduce)').matches
 function reveal(node,direction=0){
  if(!motionOK()||!node.animate)return
  node.getAnimations().filter(a=>a.id==='entrance').forEach(a=>a.cancel())
  node.animate([{opacity:.25,transform:'translate3d('+direction*22+'px,8px,0) scale(.988)'},{opacity:1,transform:'none'}],{id:'entrance',duration:350,easing:'cubic-bezier(.2,.78,.22,1)'})
 }
 function tab(index){
  if(index===previous)return
  const direction=Math.sign(index-previous)
  previous=index;navLens.select(b.querySelectorAll('nav button')[index])
  const home=index===0
  el('pageTitle').textContent=home?'我的家':names[index]
  el('stage').inert=!home
  el('stage').style.visibility=home?'visible':'hidden'
  el('sheet').hidden=home;el('viewButtons').hidden=!home
  for(const [i,k] of ['devicePage','energyPage','settingsPage'].entries())el(k).hidden=index!==i+1
  b.querySelectorAll('nav button').forEach((a,i)=>a.setAttribute('aria-current',index===i?'page':'false'))
  reveal(el(['viewer','devicePage','energyPage','settingsPage'][index]),direction)
  el('sheet').scrollTop=0
  if(index===2)window.dispatchEvent(new Event('energy-resize'))
 }
 tab(0)
 function tick(){
  const now=new Date()
  el('clockTime').textContent=now.toTimeString().slice(0,5)
  el('today').textContent=now.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})
  el('localstatus').textContent='v'+version+' · '+el('status').textContent.split(' · ')[0]
 }
 tick();setInterval(tick,5000)
 if(downloadURL){
  const row=document.createElement('div')
  row.className='bar'
  row.innerHTML='<div>私人模型包<br><small>登录 GitHub 下载 ZIP，再点「更新模型」选择文件</small></div>'
  const link=document.createElement('a')
  link.href=downloadURL;link.target='_blank';link.rel='noopener noreferrer'
  link.style.cssText='color:var(--gold);background:#ffffff0e;text-decoration:none;white-space:nowrap;padding:13px 16px;border-radius:24px;display:inline-block'
  link.textContent='下载最新版'
  row.append(link);el('swapModel').closest('.bar').after(row)
 }
 el('swapModel').onclick=()=>el('pick').click()
 el('prevModel').onclick=restoreModel
 local('lastModel').then(old=>el('prevModel').hidden=!old)
 el('upgradeCheck').onclick=()=>check(true)
 const deviceAdapter={execute:(cmd,arg)=>frame.contentWindow.postMessage({cmd,arg},'*'),preview:detail=>window.dispatchEvent(new CustomEvent('home:local-intent',{detail}))}
 b.onclick=e=>{let t=e.target.closest('[data-tab]');if(t)return tab(+t.dataset.tab);let a=e.target.closest('[data-c]');if(a?.dataset.c==='mounts')return requestMounts();if(a)deviceAdapter.execute(a.dataset.c,Number(a.dataset.i))}
 window.addEventListener('message',e=>{
  if(e.source!==frame.contentWindow||!e.data)return
  const d=e.data
  if(d.kind==='wide'||d.kind==='back'){
    const wide=d.kind==='wide'
    document.body.classList.toggle('expanded',wide)
    el('stage').inert=!wide&&!el('sheet').hidden
    el('stage').style.visibility=wide||el('sheet').hidden?'visible':'hidden'
    el('sheet').inert=wide;reveal(wide||el('sheet').hidden?el('viewer'):el('sheet'))
  }
  if(d.kind==='intent')return deviceAdapter.preview(d.payload)
  if(d.kind!=='board')return
  if(supportsMounts!==!!d.mounts){
   supportsMounts=!!d.mounts
   el('mounts').title=supportsMounts?'查看安装点位':'安装点位 · 需更新户型文件'
   el('modelEdition').textContent=supportsMounts?'已载入安装点位 · 可直接导入 ZIP':'当前户型未包含安装点位，请更新模型 ZIP 或 HTML'
  }
  const count=d.lamps+' / '+d.total+' 盏亮灯'
  el('countText').textContent=count
  for(let v of ['iso','plan','clean'])el(v).classList.toggle('active',!!(v==='clean'?d.clean:v==='plan'?d.plan:!d.plan))
  for(const id of ['plan','iso','clean'])el(id).setAttribute('aria-pressed',el(id).classList.contains('active'))
  viewLens.select(el(d.plan?'plan':'iso'))
  function btn(cmd,i,name,info,on){
   let a=document.createElement('button');a.dataset.c=cmd;a.dataset.i=i
   if(cmd==='scene'){a.innerHTML=icon(i);a.classList.toggle('active',i===d.active)}
   a.append(String(name))
   if(info){let s=document.createElement('span');s.textContent=info+'  ›';if(on)s.className='lit';a.append(s)}
   return a
  }
  if(!el('lightgrid').children.length)el('lightgrid').replaceChildren(...d.zones.map(([name,on],i)=>{let a=btn('zone',i,name);a.prepend(document.createRange().createContextualFragment(icon(4)));a.classList.toggle('on',on);a.setAttribute('aria-pressed',on);return a}))
  d.zones.forEach(([,on],i)=>{const a=el('lightgrid').children[i];a.classList.toggle('on',on);a.setAttribute('aria-pressed',on)})
  if(!el('scenegrid').querySelector('button'))el('scenegrid').prepend(...d.scenes.map((s,i)=>btn('scene',i,s)))
  Array.from(el('scenegrid').querySelectorAll('button')).forEach((a,i)=>{a.classList.toggle('active',i===d.active);a.setAttribute('aria-pressed',i===d.active)})
  sceneLens.select(el('scenegrid').querySelector('button.active'))
  for(let key of ['ac','curtain','tv'])el(key).replaceChildren(...d[key].map((s,i)=>btn(key,i,...s)))
  el('tv').append(btn('control',0,'全屋照明',count,d.lamps),btn('edit',0,'家具布局','编辑'))
 })
 el('viewer').append(frame)
 energyBoard()
 liveGrid(pack)
}

async function energyBoard(){
 const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
 const today=()=>iso(new Date())
 let energyKey='energy-new-home',records=await local(energyKey)||{},days=7
 const oldBtn=el('gridLegacy')
 oldBtn.hidden=!Object.keys(await local('energy')||{}).length
 oldBtn.onclick=async()=>{
  const key=energyKey==='energy'?'energy-new-home':'energy'
  const data=await local(key)||{}
  energyKey=key;records=data;oldBtn.textContent=key==='energy'?'返回新房':'旧账本';el('gridOpen').hidden=key==='energy';drawChart()
 }
 const dlg=document.createElement('dialog')
 dlg.innerHTML='<div class="row"><h2>本机用电记录</h2><button id="cancelBill">关闭</button></div><small>按网上国网的用电日期填写。留空表示未知，同日只更新填写的项目。</small><div class="fields"><label>用电日期<input type="date" id="billDate"></label><label>用电量（度）<input inputmode="decimal" id="billK"></label><label>当日电费（元）<input inputmode="decimal" id="billF"></label><label>账户余额（元）<input inputmode="decimal" id="billB"></label></div><details id="batch"><summary>批量粘贴</summary><small>展开时只保存下方内容。每行依次为 YYYY-MM-DD、用电量、当日电费、余额。用逗号或制表符分隔，缺项留空。请勿填写户号。</small><textarea id="many" rows="5" placeholder="日期,用电量,当日电费,余额"></textarea></details><p id="err" role="alert"></p><div class="row"><button id="deleteDay">删除当日</button><button id="saveBill" class="primary">保存记录</button></div>'
 document.body.append(dlg)

 const grid=document.createElement('dialog')
 grid.id='gridPanel'
 grid.innerHTML='<style>#gridPanel{width:min(610px,95vw);box-sizing:border-box}#gridPanel input{box-sizing:border-box}#gridCells{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}#gridCells label{margin:3px 0}#gridCells input{padding:9px 4px;text-align:center}#gridPanel small{display:block;line-height:1.6}#gridPanel summary{padding:10px 0}#gridCells input:invalid{border-color:orange}#gridPanel [hidden]{display:none!important}#gridPanel button{min-height:44px}#gridMessage{color:#ffd590}</style><div class="row"><h2>网上国网 · 新房</h2><button id="gridExit">关闭</button></div><small>先在网上国网切换到新房。截图仅在本机识别，不保存原图。请核对月份与度数。</small><div class="fields"><label>用电月份<input id="gridMonth" type="month"></label><label>本月累计（度）<input id="gridTotal" inputmode="decimal" placeholder="用日历下方数字校验"></label></div><input type="file" id="gridFile" accept="image/*" hidden><button id="gridPhoto">选择用电日历截图</button><small>白底、保留完整七列，从 1 日开始。建议裁掉地址和户号。</small><details id="gridPaste"><summary>从实况文本粘贴日历</summary><textarea rows="3" id="gridRaw" placeholder="从 1 日起的日期和度数"></textarea><button id="gridParse">识别文字</button></details><div id="gridCells"></div><p id="gridSum"></p><div class="fields"><label>余额查询日<input type="date" id="gridDate"></label><label>账户余额（元）<input id="gridBalance" inputmode="text" placeholder="可单独保存，欠费用负数"></label></div><p id="gridMessage" role="alert"></p><div class="row"><button id="gridReset">清空预览</button><button id="gridSave" class="primary">核对并保存</button></div>'
 document.body.append(grid)
 const cells=el('gridCells'),gm=el('gridMonth'),gd=el('gridDate'),gb=el('gridBalance'),gt=el('gridTotal'),note=el('gridMessage')
 const limit=()=>gm.value===today().slice(0,7)?Number(today().slice(-2)):new Date(+gm.value.slice(0,4),+gm.value.slice(-2),0).getDate()
 let serial=0
 function resetGrid(){
  serial++;cells.replaceChildren();el('gridFile').value='';el('gridRaw').value='';note.textContent='';el('gridSum').textContent='';gt.value=''
 }
 el('gridReset').onclick=()=>{resetGrid();gb.value=''}
 gm.onchange=resetGrid
 grid.onclose=()=>{resetGrid();gb.value=''}
 el('gridExit').onclick=()=>grid.close()
 el('gridOpen').onclick=()=>{gm.value=gm.max=today().slice(0,7);gd.value=gd.max=today();grid.showModal()}
 el('gridPhoto').onclick=()=>el('gridFile').click()
 const validMonth=()=>{if(!/^20\d\d-(0[1-9]|1[012])$/.test(gm.value)||gm.value>today().slice(0,7))throw Error('请先选用电月份')}
 function summary(){
  let sum=0,n=0
  for(const a of cells.querySelectorAll('input'))if(a.value&&a.checkValidity()){sum+=Math.round(+a.value*100);n++}
  el('gridSum').textContent=n?n+' 天合计 '+(sum/100).toFixed(2)+' 度':''
  return sum
 }
 cells.oninput=summary
 function showGrid(vals){
  if(!vals.length)throw Error('请核对日期和用电量')
  cells.replaceChildren()
  vals.forEach((s,i)=>{
   const l=document.createElement('label'),a=document.createElement('input')
   l.textContent=(i+1)+' 日';a.inputMode='decimal';a.pattern='[0-9]{1,3}([.][0-9]{1,2})?';a.required=true;a.value=s==='?'?'':s;a.placeholder='待核对';l.append(a);cells.append(l)
  })
  summary();note.textContent='请核对每日数字并填入累计度数。';el('gridPaste').open=false
 }
 el('gridParse').onclick=()=>{
  serial++;cells.replaceChildren();summary()
  try{validMonth();showGrid(gridText(el('gridRaw').value,gm.value,limit()))}catch(e){note.textContent=e.message}
 }
 el('gridFile').onchange=async e=>{
  const f=e.target.files[0];if(!f)return
  const token=++serial,url=URL.createObjectURL(f)
  cells.replaceChildren();summary();note.textContent='正在本机读取…'
  try{
   validMonth();const img=new Image();img.src=url;await img.decode()
   if(token!==serial)return
   const c=document.createElement('canvas');c.width=Math.min(img.width,1440);c.height=Math.round(img.height*c.width/img.width)
   if(!c.width||c.height>5000)throw Error('请裁剪到用电日历部分')
   c.getContext('2d').drawImage(img,0,0,c.width,c.height)
   showGrid(gridRead(c,new Date(gm.value+'-01T12:00:00').getDay(),limit()))
  }catch(err){if(token===serial)note.textContent=err.message}
  finally{URL.revokeObjectURL(url);e.target.value=''}
 }
 el('gridSave').onclick=async()=>{
  try{
   const inputs=[...cells.querySelectorAll('input')],next={...records},balance=gb.value.trim()
   if(!inputs.length&&!balance)throw Error('请选择日历或填写账户余额')
   let changed=0
   function add(d,i,v){
    const row=[...(next[d]||[null,null,null])]
    if(row[i]!=null&&row[i]!==v)changed++
    row[i]=v;next[d]=row
   }
   if(inputs.length){
    validMonth()
    if(inputs.length>limit()||inputs.some(a=>!a.checkValidity()))throw Error('请补齐或修正标黄的度数')
    if(!/^\d{1,6}(\.\d{1,2})?$/.test(gt.value.trim())||Math.round(+gt.value*100)!==summary())throw Error('请核对本月累计和每日度数，合计一致才能保存')
    inputs.forEach((a,i)=>add(gm.value+'-'+String(i+1).padStart(2,'0'),0,+a.value))
   }
   if(balance){
    if(!/^-?\d{1,7}(\.\d{1,2})?$/.test(balance)||!gd.value||gd.value>today()||iso(new Date(gd.value+'T12:00:00'))!==gd.value)throw Error('请检查余额和查询日期')
    add(gd.value,2,+balance)
   }
   if(!confirm('确认来自新房户号？将保存 '+inputs.length+' 天用电量'+(balance?'、余额 '+balance+' 元':'')+(changed?'，覆盖 '+changed+' 项已有数值':'')+'。'))return
   await local(energyKey,next);records=next;grid.close();drawChart()
  }catch(e){note.textContent=e.message}
 }

 const exportBtn=document.createElement('button');exportBtn.textContent='导出账单'
 el('record').before(exportBtn)
 exportBtn.onclick=async()=>{
  const rows=Object.keys(records).sort().map(k=>[k,...records[k]].join(','))
  if(!rows.length)return msg('还没有可导出的账单')
  const file=new File([rows.join('\n')],'Energy-'+energyKey+'-'+today()+'.csv',{type:'text/csv'})
  try{if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file]});return}}catch(e){if(e.name==='AbortError')return}
  const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }
 function loadDate(){
  const a=records[el('billDate').value]||[]
  ;['billK','billF','billB'].forEach((k,i)=>el(k).value=a[i]??'')
  el('deleteDay').disabled=!a.length;el('err').textContent=''
 }
 el('billDate').onchange=loadDate
 el('record').onclick=()=>{
  el('batch').open=false;el('many').value=''
  el('billDate').max=today();el('billDate').value=today();loadDate();dlg.showModal()
 }
 el('cancelBill').onclick=()=>dlg.close()
 async function write(next){
  try{await local(energyKey,next);records=next;dlg.close();drawChart()}
  catch{el('err').textContent='本机保存失败，请检查存储空间'}
 }
 el('deleteDay').onclick=()=>{
  let date=el('billDate').value
  if(!el('batch').open&&confirm('删除 '+date+' 的记录？')){let next={...records};delete next[date];write(next)}
 }
 el('batch').ontoggle=()=>el('deleteDay').hidden=el('batch').open
 el('saveBill').onclick=()=>{
  let rows=el('batch').open?el('many').value.split(/\r?\n/).filter(s=>s.trim()).map(s=>s.split(/[,，\t]/)):[['billDate','billK','billF','billB'].map(k=>el(k).value)]
  let next={...records}
  if(!rows.length){el('err').textContent='请粘贴用电记录';return}
  for(let i=0;i<rows.length;i++){
   let [date,...v]=rows[i].map(x=>x.trim())
   if(!/^\d{4}-\d\d-\d\d$/.test(date)||iso(new Date(date+'T12:00:00'))!==date||date>today()||!v.some(Boolean)||v.length>3||v.some((s,j)=>s&&(!/^-?\d{1,7}(\.\d{1,4})?$/.test(s)||j===0&&Number(s)<0))){
    el('err').textContent='请检查第 '+(i+1)+' 行日期和数字，至少填写一项有效数值';return
   }
   next[date]=[0,1,2].map(j=>v[j]?Number(v[j]):next[date]?.[j]??null)
  }
  write(next)
 }
 const dateLens=lensTrack(el('week').parentNode,{drag:true})
 el('week').onclick=()=>{days=7;drawChart()}
 el('month').onclick=()=>{days=30;drawChart()}
 function drawChart(){
  el('week').classList.toggle('active',days===7);el('month').classList.toggle('active',days===30)
  dateLens.select(el(days===7?'week':'month'));el('week').setAttribute('aria-pressed',days===7);el('month').setAttribute('aria-pressed',days===30)
  const dates=Object.keys(records).sort(),end=dates.at(-1)||today()
  const range=Array.from({length:days},(_,i)=>{let d=new Date(end+'T12:00:00');d.setDate(d.getDate()+i+1-days);return iso(d)})
  el('gridStatus').textContent=(energyKey==='energy'?'旧账本':'新房')+' · 本机记录 · '+(dates.filter(d=>records[d][0]!=null).at(-1)||'暂无电量')
  const balance=dates.filter(d=>records[d][2]!=null).at(-1)
  const vals=i=>range.map(d=>records[d]?.[i]).filter(v=>v!=null)
  const sum=i=>vals(i).length?vals(i).reduce((a,b)=>a+b,0).toFixed(2):'—'
  el('totals').innerHTML=[['余额 · 元',balance?records[balance][2].toFixed(2):'—'],['已记电量 · 度',sum(0)],['已记电费 · 元',sum(1)],['有电量记录 · 天',vals(0).length+' / '+days]].map(([s,v])=>'<div><small>'+s+'</small><strong>'+v+'</strong></div>').join('')
  el('source').textContent=dates.length?range[0]+' 至 '+end+'　·　本机录入，电费已记 '+vals(1).length+' 天'+(balance?'　·　余额截至 '+balance:''):'手动记录只在本机保存，缺失日期不估算'
  const chart=el('chart')
  if(!vals(0).length){chart.innerHTML='<div class="empty">'+icon(10)+'每日用电量<small>录入每日用电量后，这里会显示日期和度数。</small></div>';return}
  let w=Math.max(chart.clientWidth,days*98),max=Math.max(1,...vals(0)),line='',dots='',prev=false
  range.forEach((d,i)=>{
   let x=(i+.5)*w/days,v=records[d]?.[0],y=142-106*v/max
   dots+='<text x="'+x+'" y="174">'+d+'</text>'
   if(v!=null){
    line+=(prev?'L':'M')+x+' '+y+' '
    dots+='<circle fill="#88beff" cx="'+x+'" cy="'+y+'" r="4"/><text fill="#d9eaff" x="'+x+'" y="'+(y-12)+'">'+v+'</text>'
   }
   prev=v!=null
  })
  chart.innerHTML='<svg role="img" aria-label="每日用电量，单位度" style="min-width:'+w+'px" viewBox="0 0 '+w+' 194" text-anchor="middle">'+[36,89,142].map(y=>'<path d="M0 '+y+'H'+w+'" stroke="#263142"/>').join('')+'<path d="'+line+'" stroke="#7cb6ff" stroke-width="2" fill="none"/>'+dots+'</svg>'
  chart.scrollLeft=chart.scrollWidth
 }
 drawChart();window.addEventListener('energy-resize',drawChart);window.addEventListener('resize',drawChart)
}

function gridText(raw,month,limit){
 let t=raw.normalize('NFKC').trim()
 const ym=t.match(/(20\d\d)年\s*(\d{1,2})月/)
 if(ym&&ym[1]+'-'+ym[2].padStart(2,'0')!==month)throw Error('请核对截图月份')
 t=t.replace(/^[\s\S]*?日\s*一\s*二\s*三\s*四\s*五\s*六/,'').split(/当月最高|本月累计|当月最低/)[0].trim()
 if(!t||!/^[\d.\s,，日度]+$/.test(t))throw Error('请只复制日期和度数，去掉标题、地址和其他文字')
 const tokens=t.split(/[\s,，日度]+/).filter(Boolean),rows=[]
 let day=1
 for(let i=0;i<tokens.length;){
  let n=0
  while(n<7&&Number(tokens[i+n])===day+n&&!tokens[i+n]?.includes('.'))n++
  if(!n||day+n-1>31)throw Error('日期不连续，请从 1 日开始复制，或改用截图')
  i+=n
  for(let j=0;j<n;j++,day++){
   const value=tokens[i+j]
   if(value==null)break
   if(!/^\d{1,3}(?:\.\d{1,2})?$/.test(value)||day>limit)throw Error('请核对月份、日期和每日度数')
   rows.push(value)
  }
  i+=n
 }
 return rows
}
function gridRead(c,offset,limit){
 const w=c.width,h=c.height,p=c.getContext('2d').getImageData(0,0,w,h).data
 const runs=(start,end,on)=>{
  const a=[]
  for(let i=start;i<end;){if(!on(i)){i++;continue}const l=i++;while(i<end&&on(i))i++;a.push([l,i])}
  return a
 }
 function ink(x,y){const i=(y*w+x)*4;return p[i+3]>140&&p[i]+p[i+1]+p[i+2]<525}
 const bands=runs(0,h,y=>{let n=0;for(let x=0;x<w;x++)if(ink(x,y)&&++n>w*.0015)return true;return false})
 .filter(([a,b])=>b-a>w*.014&&b-a<w*.042)
 const glyph=(at,l,r,t,b)=>{
  const v=[]
  for(let y=0;y<20;y++)for(let x=0;x<14;x++)v.push(+at(l+Math.floor((x+.5)*(r-l)/14),t+Math.floor((y+.5)*(b-t)/20)))
  return v
 }
 const fonts=[]
 for(const face of ['Arial','system-ui','sans-serif','Verdana','Trebuchet MS']){
  const a=document.createElement('canvas');a.width=70;a.height=80
  const g=a.getContext('2d')
  for(let d=0;d<10;d++){
   g.clearRect(0,0,70,80);g.font='52px '+face;g.fillText(d,8,60)
   const data=g.getImageData(0,0,70,80).data,at=(x,y)=>data[(70*y+x)*4+3]>114
   let l=70,r=0,t=80,b=0
   for(let y=0;y<80;y++)for(let x=0;x<70;x++)if(at(x,y)){l=Math.min(x,l);r=Math.max(x+1,r);t=Math.min(y,t);b=Math.max(y+1,b)}
   fonts.push([d,glyph(at,l,r,t,b)])
  }
 }
 function read(t,b,col){
  const spans=runs(Math.round(col*w/7),Math.round((col+1)*w/7),x=>{for(let y=t;y<b;y++)if(ink(x,y))return true;return false})
  if(!spans.length)return ''
  let s=''
  for(const [l,r] of spans){
   let top=b,bot=t
   for(let y=t;y<b;y++)for(let x=l;x<r;x++)if(ink(x,y)){top=Math.min(top,y);bot=Math.max(bot,y+1)}
   if(bot-top<(b-t)*.35){s+='.';continue}
   const v=glyph(ink,l,r,top,bot)
   let best=80,ch='?'
   for(const [d,f] of fonts){let dist=0;for(let k=0;k<v.length;k++)dist+=v[k]!==f[k];if(dist<best){best=dist;ch=d}}
   s+=ch
  }
  return s
 }
 const out=[]
 for(let i=0;i<bands.length-1;i++){
  const [t,b]=bands[i],[u,v]=bands[i+1]
  if(u-b>w*.045||u-b<w*.004)continue
  let hits=0
  const row=[]
  for(let j=0;j<7;j++){
   const day=7*out.length+j-offset+1
   if(day<1||day>limit)continue
   if(+read(t,b,j)===day)hits++
   const s=read(u,v,j)
   row.push(/^\d{1,3}(\.\d{1,2})?$/.test(s)?s:s?'?':'')
  }
  if(hits>=1&&row.some(Boolean)&&row.length){out.push(row);i++}
 }
 const values=out.flat()
 while(values.length&&!values.at(-1))values.pop()
 if(!values.length)throw Error('未识别到本月日历。请检查月份，使用白底原图或改用文字。')
 return values
}

function gridSnapshot(raw,previous,today){
 const bad=()=>{throw Error('数据格式异常，已保留上次结果')}
 const valid=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&d<=today&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
 const num=x=>{
  if(x==null||x==='unknown'||x==='unavailable')return null
  if(!['string','number'].includes(typeof x)||!/^[-+]?\d+(\.\d+)?$/.test(String(x))||!Number.isFinite(+x))bad()
  return +x
 }
 const rows=raw?.latest_daily_usage?.daily_history
 if(raw?.schema!=='homepad-grid-v1'||!Array.isArray(rows)||!rows.length||rows.length>100)bad()
 if(raw.source!==undefined&&!/^[a-f0-9]{32}$/.test(raw.source))bad()
 if(!raw.source||previous&&previous.source!==raw.source)throw Error('数据源已变更，请重新确认新房')
 const dates=new Set(),daily={...previous?.daily}
 for(const r of rows){
  if(!valid(r.day)||dates.has(r.day))bad()
  dates.add(r.day)
  const [k,c,...periods]=[r.usage,r.charge,r.tip,r.peak,r.flat,r.valley].map(num)
  if(k<0||periods.some(n=>n<0))bad()
  daily[r.day]=[k??daily[r.day]?.[0]??null,c??daily[r.day]?.[1]??null,null,...periods.map((v,i)=>v??daily[r.day]?.[i+3]??null)]
 }
 const last=rows.filter(x=>x.usage!=null&&num(x.usage)!=null).map(x=>x.day).sort().at(-1)
 if(!last||last<previous?.last)bad()
 const bills={...previous?.bills}
 for(const r of raw.latest_month_usage?.monthly_bill_history||[]){
  if(!valid(r.month+'-01'))bad()
  bills[r.month]=[num(r.usage),num(r.charge)]
 }
 const acct=raw.account_balance
 const amount=num(acct?.state),due=num(raw.amount_due?.state)
 const d=String(acct?.balance_date||'').replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3').slice(0,10)
 const balanceDate=valid(d)?d:null
 const stamp=balanceDate&&/^\d{4}-\d\d-\d\d[ T]([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(acct.balance_date)?acct.balance_date.replace('T',' '):balanceDate
 if(previous?.balanceDate&&(!balanceDate||balanceDate<previous.balanceDate))bad()
 if(previous?.stamp&&stamp&&stamp<previous.stamp)bad()
 if(previous?.amount!=null&&amount==null&&due==null)bad()
 if(raw.reported_totals){
  const windowSum=(n,total)=>{
   if(total==null)return
   let sum=0
   for(let j=0;j<n;j++){
    const day=new Date(Date.parse(last)-86400000*j).toISOString().slice(0,10)
    if(!dates.has(day)||daily[day]?.[0]==null)bad()
    sum+=daily[day][0]
   }
   if(Math.abs(sum-num(total))>(n+1)*0.005+1e-7)bad()
  }
  windowSum(7,raw.reported_totals.days7)
  windowSum(rows.length===31?31:30,raw.reported_totals.days30)
 }
 return {span:rows.length===31&&raw.reported_totals?.days30!=null?31:30,source:raw.source,daily,bills,last,amount,due,balanceDate,stamp,week:num(raw.reported_totals?.days7),month:num(raw.reported_totals?.days30),prepaid:acct?.account_type==='prepaid',total:num(raw.current_month_usage?.state),time:Date.now()}
}
async function readGrid(c,previous,today){
 if(!c.host.startsWith('https://'))throw Error('请核对 HTTPS 地址')
 const u=new URL(c.host)
 if(u.protocol!=='https:'||u.origin!==c.host||u.origin===location.origin||!/^[a-fA-F0-9]{64}$/.test(c.key))throw Error('请核对 HTTPS 地址和专用只读密钥')
 const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),15000)
 try{
  const res=await fetch(u.origin+'/api/homepad_grid/v1',{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:ac.signal,headers:{'X-Homepad-Key':c.key}})
  if([401,403].includes(res.status))throw Error('授权失败，请检查专用密钥')
  if(!res.ok)throw Error('数据源暂时不可用')
  return gridSnapshot(await res.json(),previous,today)
 }finally{clearTimeout(timer)}
}
async function liveGrid(pack){
 const box=document.createElement('article')
 el('energyPage').prepend(box)
 box.style.marginBottom='14px'
 box.innerHTML='<div class="bar"><h2>新房 · 国网用电</h2><div class="row"><button id="loadGridPack">载入私有账单</button><input hidden id="gridPack" type="file" accept=".zip,.json,application/zip,application/json,application/x-zip-compressed"><button id="refreshMeter" hidden>刷新</button><button id="pairMeter">连接数据源</button></div></div><small id="meterState" role="status"></small><div id="meterBody" hidden><div class="metrics" id="meterValues"></div><small id="meterInfo"></small><div id="meterPlot" style="overflow:auto;margin:20px 0"></div><details><summary>分时用电与月账单</summary><p id="meterPeriods"></p><div id="meterBills"></div></details></div>'
 const dlg=document.createElement('dialog')
 dlg.innerHTML='<div class="row"><h2>国网 · 只读连接</h2><button id="endMeter">关闭</button></div><small>需要已部署的只读服务。请核对服务绑定的是新房。只填写专用密钥，不要填写国网密码或 HA 令牌。连接信息与账单会保存在本机。</small><label>自己的服务地址<input autocomplete="off" id="meterHost" placeholder="https://…"></label><label>64 位只读密钥<input autocomplete="off" type="password" id="meterKey" autocapitalize="none" spellcheck="false" placeholder="64 位，仅限 0–9 和 a–f"></label><div class="row"><button id="makeMeterKey">生成新密钥</button><button id="copyMeterKey" disabled>复制密钥</button></div><small id="meterHint" aria-live="polite"></small><small id="meterError" role="alert"></small><div class="row"><button id="forgetMeter">断开并清空同步缓存</button><button class="primary" id="acceptMeter">验证并连接</button></div>'
 document.body.append(dlg)
 const now=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
 const storage='homepad-grid-v1'
 let data=await local(storage),busy=false,problem='',attempt=0
 const fmt=n=>n==null?'—':n.toFixed(2)
 function paint(){
  const v=data?.value
  const packed=!!data?.packed,reported=v?.week!=null||v?.month!=null
  el('loadGridPack').disabled=busy
  el('refreshMeter').hidden=!v||packed;el('meterBody').hidden=!v;el('pairMeter').textContent=v?'连接管理':'连接数据源'
  el('meterState').textContent=busy?'正在核对数据…':v?(packed?'私有账单 · 手动载入于':problem?problem+' · 上次缓存':reported?'仓库读取时间':'最近读取')+' '+new Date(v.time).toLocaleString()+' · 电量截至 '+v.last:'选择私有 ZIP 或 electricity.json，仅载入账单，不更改模型'
  el('gridConnection').textContent=v?packed?'私有账单 · 电量截至 '+v.last:problem?'同步异常 · 已保留缓存':'已配置 · 电量截至 '+v.last:'未连接'
  if(!v)return
  const a=v.daily[v.last],low=v.prepaid&&v.amount!=null&&v.amount<20
  el('meterValues').innerHTML=(reported?[['余额 · 元',v.amount],['最近一日 · 度',a[0]],['官网近 7 天 · 度',v.week],[v.span===31?'官网合计 · 31 天（度）':'官网近 30 天 · 度',v.month]]:[['余额 · 元',v.amount],['应交 · 元',v.due],['最近一日 · 度',a[0]],['本月累计 · 度',v.total]]).map(([k,n])=>'<div><small>'+k+'</small><strong>'+fmt(n)+'</strong></div>').join('')
  el('meterInfo').textContent=(low?'余额低于 20 元 · ':'')+(v.balanceDate?'余额截至 '+(v.stamp||v.balanceDate):'余额日期未提供')+(Date.parse(now())-Date.parse(v.last)>172800000?' · 电量已有两天以上未更新':'')
  if(reported)el('meterInfo').textContent+=' · 官网合计与逐日显示值之和可能有差异'
  const span=v.span===31?31:30,plot=el('meterPlot'),days=Array.from({length:span},(_,i)=>new Date(Date.parse(v.last)-(span-1-i)*86400000).toISOString().slice(0,10))
  if(reported)el('meterInfo').textContent+=' · '+days[0]+' 至 '+v.last
  const high=Math.max(1,...days.map(d=>v.daily[d]?.[0]??0))
  plot.innerHTML='<div style="display:flex;align-items:end;width:max-content">'+days.map(d=>{const n=v.daily[d]?.[0];return '<div style="width:52px;text-align:center;font-size:12px">'+fmt(n)+'<div style="margin:6px auto;width:17px;border-radius:6px;background:#9dcaff;height:'+(n==null?0:Math.max(2,95*n/high))+'px"></div>'+d.slice(5)+'</div>'}).join('')+'</div>'
  plot.scrollLeft=plot.scrollWidth
  el('meterPeriods').textContent=v.last+'（度） '+['尖','峰','平','谷'].map((k,i)=>k+' '+fmt(a[3+i])).join('　')
  el('meterBills').innerText=Object.keys(v.bills).sort().reverse().map(m=>m+'　'+fmt(v.bills[m][0])+' 度　'+fmt(v.bills[m][1])+' 元').join('\n')||'尚无已结算月账单'
 }
 async function sync(config=data?.config,pair=false){
  if(!config||busy)return
  busy=true;attempt=Date.now();paint();el('acceptMeter').disabled=true
  try{
   const value=await readGrid(config,pair?null:data?.value,now())
   if(pair&&data?.value?.source===value.source&&(value.last<data.value.last||(value.stamp||'')<(data.value.stamp||data.value.balanceDate||'')))throw Error('数据源记录较旧，已保留本机账单')
   if(pair&&(!dlg.open||!confirm('电量截至 '+value.last+'，当日 '+fmt(value.daily[value.last][0])+' 度。确认这是新房？将替换原同步缓存。')))return
   const next={config,value};await local(storage,next);data=next;problem=''
   if(pair)dlg.close()
  }catch(e){
   const status=/^(授权失败|数据源|数据格式|请核对)/.test(e.message)?e.message:'读取失败，请检查网络、地址和存储空间'
   if(pair)el('meterError').textContent=status
   else problem=status
  }finally{busy=false;paint();el('acceptMeter').disabled=false}
 }
 const keyField=el('meterKey'),keyHint=el('meterHint')
 function validateKey(){
  const s=keyField.value.trim(),ok=/^[a-fA-F0-9]{64}$/.test(s)
  el('copyMeterKey').disabled=!ok
  keyHint.textContent=!s?'已在 Cloudflare 设置过 64 位 READ_KEY 的用户请直接粘贴。':s.length!==64?'当前 '+s.length+' 位，需要 64 位。可生成新密钥并同步修改 Cloudflare 的 READ_KEY。':ok?'格式正确，请确保与 Cloudflare 的 READ_KEY 完全一致。':'密钥只能包含数字和字母 A–F。'
  el('meterError').textContent=''
  return ok
 }
 keyField.oninput=validateKey
 el('makeMeterKey').onclick=()=>{
  if((keyField.value||data?.config)&&!confirm('生成后需要手动修改 Cloudflare 的 READ_KEY。继续吗？'))return
  keyField.value=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')
  validateKey()
  keyHint.textContent='已在本机生成。请复制并保存，替换 Cloudflare 的 READ_KEY 并部署，再回来验证。不会自动修改云端。'
 }
 el('copyMeterKey').onclick=async()=>{
  if(!validateKey())return
  try{await navigator.clipboard.writeText(keyField.value.trim());keyHint.textContent='已复制。请在 Cloudflare 更新 READ_KEY 并部署，REPO_TOKEN 保持不变。'}
  catch{keyField.type='text';keyField.focus();keyField.select();keyHint.textContent='请手动复制选中的密钥，离开输入框后自动隐藏。'}
 }
 keyField.onblur=()=>keyField.type='password'
 el('pairMeter').onclick=()=>{validateKey();el('meterHost').value=data?.config?.host||'';el('meterError').textContent='';el('forgetMeter').hidden=!data;dlg.showModal()}
 el('endMeter').onclick=()=>dlg.close()
 dlg.onclose=()=>{keyField.value='';keyField.type='password';validateKey()}
 el('acceptMeter').onclick=()=>validateKey()&&sync({host:el('meterHost').value.trim().replace(/\/+$/,''),key:el('meterKey').value.trim()},true)
 el('forgetMeter').onclick=async()=>{
  if(busy||!confirm('清除本机只读密钥与国网账本？手动记录保留。'))return
  await local(storage,null);data=null;dlg.close();paint()
  for(const k of ['meterValues','meterPlot','meterBills','meterPeriods','meterInfo'])el(k).replaceChildren()
 }
 el('refreshMeter').onclick=()=>sync()
 el('loadGridPack').onclick=()=>el('gridPack').click()
 el('gridPack').onchange=async e=>{
  const f=e.target.files[0];e.target.value=''
  if(!f||busy)return
  busy=true;paint()
  try{
   const file=await readModelFile(f,true)
   const raw=JSON.parse(await file.text())
   const value=gridSnapshot(raw,data?.packed?data.value:null,now())
   if(!confirm('载入新房账单？电量截至 '+value.last+'，余额 '+fmt(value.amount)+' 元。'+(data?.config?'将断开现有只读服务。':'')+'家具和手动记录保留。'))return
   const next={packed:true,value}
   await local(storage,next);data=next;problem=''
  }catch(e){msg(e instanceof SyntaxError?'请选正确的私有账单包':e.message)}
  finally{busy=false;paint()}
 }
 const tick=()=>{if(data?.config&&!document.hidden&&Date.now()-attempt>300000&&Date.now()-data.value.time>3600000)sync()}
 window.addEventListener('energy-resize',()=>{paint();tick()})
 document.addEventListener('visibilitychange',tick)
 window.addEventListener('online',()=>{if(problem)sync()})
 setInterval(tick,300000);paint();tick()
 if(!data&&pack&&/\.zip$/i.test(pack.name)){
  try{
   const f=await readModelFile(pack,true)
   await el('gridPack').onchange({target:{files:[f]}})
  }catch{/* Older archives have no electricity data. */}
 }
 pack=null
}
