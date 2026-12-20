'use strict'
const el=id=>document.getElementById(id)
const version='1.2.0'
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
 frame.srcdoc=dashboardPage(page);makeBoard(frame)
 setTimeout(()=>{if(!shown)msg('模型未能启动，请检查 WebGL 后重试',()=>location.reload(),'重载')},12000)
}
el('pick').onchange=async e=>{
 const file=e.target.files[0];if(!file)return
 try{if(file.size>5000000)throw Error('文件过大，请选择完整的离线版 HTML');await openModel(file)}
 catch(err){msg(err.message)}e.target.value=''
}
local('model').then(entry=>entry&&openModel(entry.file,entry.digest)).catch(err=>msg('无法打开本地模型 · '+err.message))

const boardCSS="\n*{box-sizing:border-box}body.dashboard{display:block;margin:0;background:#0e1117;color:#eef1f6;font:14px/1.5 system-ui,-apple-system,\"Microsoft YaHei\",sans-serif;color-scheme:dark;--gold:#f5cf8c;--muted:#939fb0;--line:#ffffff12;--bg:#191e27;--panel:#222936;-webkit-tap-highlight-color:transparent}\n#board{max-width:1550px;margin:auto;padding:max(18px,env(safe-area-inset-top)) max(24px,env(safe-area-inset-right)) max(30px,env(safe-area-inset-bottom)) max(24px,env(safe-area-inset-left))}\n#board :is(h1,h2,h3,p){margin:0}#board button,dialog button{display:inline-flex;align-items:center;justify-content:center;gap:7px;border-radius:12px;margin:0;background:var(--panel);color:#dfe5ee;font-size:14px;padding:9px 14px;cursor:pointer;touch-action:manipulation;min-height:44px;border:1px solid var(--line)}\n#board button:hover,dialog button:hover{background:#343e50}\n#board button.active,#board button.on,dialog button.primary{background:#f3ce92;color:#231d15}\n#board button:active{transform:scale(.97)}\n#board svg,dialog svg{width:20px;height:20px;stroke:currentColor;fill:none;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}\n#board :is(.row,.bar),dialog .row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}\n#board .bar,dialog .row{justify-content:space-between}\n#board header{padding-bottom:18px}\n#board .badge{background:#253044;border-radius:14px;width:44px;height:44px;display:grid;place-items:center;color:var(--gold)}\n#board .badge svg{width:25px;height:25px}\n#board h1{font-size:19px;font-weight:600}\n#board h2,dialog h2{font-size:16px;letter-spacing:.4px;font-weight:600;display:flex;align-items:center;gap:8px}\n#board small,dialog small{font-size:12px;color:var(--muted);line-height:1.6}\n#board .gold,#board h2 svg{color:var(--gold)}\n#board .primaryArea{display:grid;grid-template-columns:clamp(215px,22vw,285px) 1fr;gap:18px}\n#board article,dialog{background:var(--bg);border:1px solid var(--line);border-radius:22px;padding:20px}\n#board aside{display:flex;flex-direction:column;gap:14px}\n#board .time{font-size:clamp(48px,5.4vw,80px);line-height:1.08;letter-spacing:-2px;font-weight:300;font-variant-numeric:tabular-nums}\n#board .weather{display:flex;gap:9px;align-items:center;margin-top:18px}\n#board .weather svg{color:var(--gold);width:28px;height:28px}\n#board .env{display:grid;grid-template-columns:1fr 1fr;margin-top:18px;border-top:1px solid var(--line);padding-top:15px}\n#board .env div+div{border-left:1px solid var(--line);padding-left:14px}\n#board strong{display:block;font-weight:510;font-size:24px;line-height:1.6;font-variant-numeric:tabular-nums}\n#board .scenes{flex:1;display:flex;flex-direction:column}\n#scenegrid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:14px;flex:1}\n#scenegrid button{flex-direction:column;min-height:61px;font-size:13px;gap:4px;padding:8px}\n#board .map{padding:0;overflow:hidden;display:flex;min-width:0;flex-direction:column;background:radial-gradient(ellipse at 54% 54%,#2a394f 0%,#151e2d 62%,#131b29)}\n#board .map>.bar{padding:15px 18px}\n#board #viewer{position:relative;flex:1;min-height:380px;overflow:hidden}\n#viewer iframe{position:absolute;inset:0;width:100%;height:100%;background:transparent}\n#board .map .foot{padding:9px 15px 12px;gap:8px}\n#board .pills{gap:2px;padding:3px;border-radius:14px;background:#0e1621;border:1px solid var(--line)}\n#board .pills button{padding:7px 14px;min-height:38px;border:0;background:transparent;font-size:13px}\n#board .pills button.active{background:#36445a;color:#ffe0a1}\n#board .pills button svg{width:16px;height:16px}\n#board .devices{display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;margin:18px 0}\n#board .devices article{min-width:0}\n#board .devices button{justify-content:space-between;text-align:left;width:100%;background:transparent;border:0;padding:8px 0;border-radius:0;border-bottom:1px solid var(--line);font-size:13px}\n#board .devices button:hover{background:#ffffff06}\n#board .devices button:last-child{border-bottom:none}\n#board .devices h2{margin-bottom:10px}\n#board .devices span{color:var(--muted);font-size:12px}\n#board .devices span.lit{color:var(--gold)}\n#board .metrics{display:grid;grid-template-columns:repeat(4,1fr);margin:22px 0 14px}\n#board .metrics>div{padding-left:18px;border-left:1px solid var(--line)}\n#board .metrics>div:first-child{border:none;padding:0}\n#board .metrics strong{font-size:26px}\n#board .trend{overflow:auto;margin-top:15px;background:#141922;border-radius:16px}\n#board .trend svg{display:block;width:100%;height:auto;stroke:none;fill:#9facbd;font-size:12px}\n#board .empty{display:grid;place-content:center;text-align:center;min-height:144px;padding:18px;gap:6px}\n#board .empty svg{width:32px;color:#93b9e6;height:32px;margin:0 auto 5px;stroke:currentColor;fill:none}\n#board footer{padding:18px 0 0}\n#board .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--gold);margin-right:6px}\nbody.expanded{overflow:hidden}body.expanded #board #viewer{position:fixed;inset:0;z-index:12;background:#142339;border-radius:0}\n#alerts{z-index:40}\ndialog{width:min(490px,94vw);color:white;padding:23px;max-height:90dvh;overflow:auto}\ndialog::backdrop{background:#02060bbd;backdrop-filter:blur(6px)}\ndialog input,dialog textarea{width:100%;min-width:0;background:#101722;color:white;border:1px solid #445066;border-radius:10px;padding:10px;font:16px system-ui;margin-top:5px}\ndialog label{display:block;background:none;color:#bcc8d9;padding:0;font-size:13px;font-weight:400;margin:12px 0}\ndialog .fields{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}\ndialog #err{color:#ffbea3}\n@media(min-width:1200px){#board #viewer{min-height:485px}}\n@media(max-width:1000px){#board{padding:16px}#board .primaryArea{grid-template-columns:195px 1fr;gap:12px}#board article{padding:14px}#board .devices{gap:10px}#board .map>.bar{padding:11px 12px}#board .pills button{padding:7px 9px}#board #viewer{min-height:325px}}\n@media(orientation:portrait),(max-width:760px){#board .primaryArea{grid-template-columns:1fr}#board aside{display:grid;grid-template-columns:1fr 1.35fr}#scenegrid{grid-template-columns:repeat(3,1fr)}#board #viewer{min-height:52vw}#board .env{margin-top:10px;padding-top:9px}#board .weather{margin-top:8px}#board .time{font-size:42px}}\n@media(max-width:690px){#board{padding:12px}#board aside,#board .devices{grid-template-columns:1fr}#board .primaryArea{display:flex;flex-direction:column}#board aside{display:contents}#board .clockCard{order:-1;display:grid;grid-template-columns:1fr 1fr;gap:6px}#board .env{border:0;margin:0;padding:0;grid-column:2;grid-row:1/3}#board .map{order:0}#board .scenes{order:1}#board .map .foot small{display:none}#board .map .foot{justify-content:center}#board .map h2{font-size:14px}#board .metrics{grid-template-columns:1fr 1fr;row-gap:15px}#board .metrics>div:nth-child(3){border:0;padding:0}#board #viewer{min-height:330px}#board .brandSub,#board #countText{display:none}#board button{padding:7px 9px;font-size:13px}#board .pills button{font-size:12px;padding:6px 7px}#board .time{font-size:36px}}\n\nbody.dashboard{background:radial-gradient(ellipse at 60% 45%,#28394f 0%,#131e2e 53%,#090f19 100%);overflow:hidden;overscroll-behavior:none}\n#board{--glass:#273548a6;--pad:clamp(16px,2.6vw,42px);--bottom:max(14px,env(safe-area-inset-bottom));position:fixed;inset:0;padding:0;max-width:none;user-select:none;-webkit-user-select:none}\n#board header{position:absolute;inset:max(14px,env(safe-area-inset-top)) var(--pad) auto;padding:0}\n#board header img{width:46px}\n#board h1{font-size:21px;letter-spacing:.5px}\n#board button{background:var(--glass);border-radius:16px}\n#board .pills{border-radius:20px;background:#0e162280}\n#board .pills button{min-height:44px;border-radius:16px}\n#board #stage,#board #sheet{position:absolute;inset:calc(max(14px,env(safe-area-inset-top)) + 64px) var(--pad) calc(78px + var(--bottom))}\n#board #stage{display:flex;align-items:stretch;gap:12px}\n#stage aside{width:clamp(180px,18vw,260px);justify-content:center;gap:30px;overflow:auto;scrollbar-width:none}\n#board .time{font-size:clamp(48px,5.7vw,77px);letter-spacing:-2px;font-weight:280}\n#timebox{padding-left:5px}\n#board #today{font-size:15px;color:#c4ccda}\n#board #scenegrid{flex:none;margin:0;gap:10px}\n#board #scenegrid button{min-height:clamp(72px,10vh,104px);border-radius:20px;gap:6px;background:linear-gradient(140deg,#ffffff13,#ffffff07);color:#d9e1ed}\n#board #scenegrid button.active,#board #lightgrid button.on{color:#ffe0a2;background:#ffcc7930;border-color:#ffcd7540}\n#board #scenegrid svg{width:23px;height:23px}\n#board #viewer{min-height:0;min-width:0;flex:1;position:relative}\nbody.expanded #board #viewer{position:fixed;inset:0}\n#board nav{position:absolute;bottom:var(--bottom);left:50%;transform:translateX(-50%);display:flex;gap:5px;padding:5px;border:1px solid #ffffff1a;border-radius:32px;background:#1a2535ec;box-shadow:0 8px 35px #0004;max-width:96%}\n#board nav button{background:none;border:0;border-radius:26px;white-space:nowrap;color:#afbbcd;min-height:50px;min-width:clamp(72px,10vw,138px);padding:8px 12px;font-size:15px}\n#board nav button[aria-current=page]{background:#354358;color:#ffe0a4}\n#board #sheet{overflow:auto;overscroll-behavior:contain;scrollbar-width:none}\n#sheet>div{margin:auto;max-width:1160px;padding:14px 0 25px}\n#sheet #settingsPage{max-width:740px}\n#sheet article{background:#1e2a3be6;border-radius:24px;padding:22px}\n#settingsPage article+article{margin-top:16px}\n#settingsPage article>.bar{padding:16px 0;border-top:1px solid var(--line);font-size:16px}\n#settingsPage h2{margin-bottom:16px}\n#board .devices button{min-height:55px;font-size:15px}\n#board .devices span,#board #sheet small{font-size:14px}\n#lightgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:18px}\n#board #lightgrid button{min-height:64px}\n#board #chart{background:#121c2a}\n#board .empty{min-height:32vh}\n#board #record{background:#f6d493;color:#322311}\n@media(orientation:portrait),(max-width:740px){\n #board #stage{flex-direction:column-reverse;gap:6px}\n #board #stage aside{width:100%;display:flex;flex-direction:row;align-items:center;justify-content:center;gap:18px}\n #board #scenegrid{grid-template-columns:repeat(6,1fr);flex:1;max-width:740px}\n #board #scenegrid button{padding:6px;min-height:74px}\n #board .time{font-size:44px}\n #board #today{font-size:12px}\n #board .devices{grid-template-columns:1fr 1fr}\n #board .devices article:last-child{grid-column:1/-1}\n}\n@media(max-height:580px) and (orientation:landscape){\n #timebox{display:none}\n #board #scenegrid button{min-height:50px;flex-direction:row;padding:4px}\n #board #stage aside{width:175px;justify-content:safe center}\n}\n@media(max-width:660px){\n #board header img,#timebox,#board #countText{display:none}\n #board #scenegrid{gap:4px}\n #board #scenegrid button{border-radius:14px;font-size:12px}\n #board .devices{grid-template-columns:1fr}\n #board .pills button{padding:6px}\n #board nav button{min-width:62px;flex-direction:column;font-size:11px;gap:2px}\n #board #viewButtons{gap:4px}\n #board h1{font-size:16px}\n #board #sheet article{padding:15px}\n}\n"

function insideBoard(){
 window.addEventListener('home:preview',e=>parent.postMessage({kind:'intent',payload:e.detail},'*'))
 const mini=()=>document.body.classList.contains('mini')
 const send=o=>parent.postMessage(o,'*')
 const back=document.createElement('button')
 back.textContent='‹ 返回总览'
 back.style.cssText='position:fixed;top:calc(78px + env(safe-area-inset-top));left:14px;z-index:99;border-radius:20px;padding:10px 14px;background:#182337;color:white;min-height:42px'
 document.body.append(back)
 window.goWide=()=>{if(mini()){document.body.classList.remove('mini');back.hidden=false;send({kind:'wide'});dirty=true}}
 function small(){
  document.body.classList.add('mini');back.hidden=true
  topView();showDevices=true;showTags=false;clean=false;view();dirty=true;send({kind:'back'})
 }
 back.onclick=()=>{if(editing)finishEdit();small()}
 small()
 let last=''
 function sync(){
  let info={kind:'board',plan:frame==='plan',clean,scenes:scenes.map(s=>s[0]),active:nowScene,
   zones:lights.map(l=>[l.name,l.on]),lamps:lights.filter(l=>l.on).length,total:lights.length,
   ac:acs.map(a=>[a.name,a.on?a.mode+' · '+a.temp+'°C':'已关闭',a.on]),
   curtain:curtains.map(c=>[c.name,c.layers.map(l=>Math.round(l.target*100)+'%').join(' / '),c.layers.some(l=>l.target>0)]),
   tv:[[tv.name,tv.on?'播放中 · 音量 '+tv.volume:'已关闭',tv.on]]}
  let str=JSON.stringify(info);if(last!==str){send(info);last=str}
 }
 window.addEventListener('message',e=>{
  if(e.source!==parent||!e.data?.cmd)return
  let {cmd,arg}=e.data
  if(cmd==='zone'&&lights[arg])setLamp(lights[arg],!lights[arg].on)
  else if(cmd==='scene')setScene(arg)
  else if(cmd==='plan')topView()
  else if(cmd==='iso')reset()
  else if(cmd==='clean')cleanMode()
  else{window.goWide()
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
 return p.replace('</style>','body.mini #labels{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-height:none!important}body.mini{background:transparent!important}body.mini :is(header,#nav,#menu,#shortcuts,#hint,#offline,#corner,#orient,#scenes,#dineStart){display:none!important}</style>')
 .replaceAll('function showDevice(d,from=false){','function showDevice(d,from=false){window.goWide?.();')
 .replace('if(editing)btm=Math.max','if(document.body.classList.contains("mini")){top=10;btm=10}if(editing)btm=Math.max')
 .replace('let px=survey?', 'if(document.body.classList.contains("mini"))usable=w-15;let px=survey?')
 .replace('const visible=!editing','if(document.body.classList.contains("mini")){minY=24;maxY=innerHeight-24}const visible=!editing')
 .replace('</script></html>',()=>'\n;('+insideBoard.toString()+')()\n</script></html>')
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
function makeBoard(frame){
 const style=document.createElement('style');style.textContent=boardCSS;document.head.append(style)
 document.body.classList.add('dashboard')
 const b=document.createElement('div');b.id='board'
 const ico=(path)=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>'
 const glyphs=[icon(0),ico('M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z'),icon(8),ico('M3 6H8M12 6H21M3 18H13M17 18H21M8 4H12V8H8ZM13 16H17V20H13Z')]
 const names=['全屋','设备','用电','设置']
 b.innerHTML='<header class="bar"><div class="row"><img src="./icon.svg" width="46" alt=""><div><h1 id="pageTitle">我的家</h1><small><i class="dot"></i>本机模拟　<span id="countText"></span></small></div></div>'+
 '<div class="row" id="viewButtons"><div class="row pills"><button id="iso" data-c="iso">立体</button><button id="plan" data-c="plan">俯视</button><button id="clean" data-c="clean">隐藏标记</button></div><button data-c="wide" aria-label="全屏">'+icon(11)+'</button></div></header>'+
 '<div id="stage"><aside><div id="timebox"><div class="time" id="clockTime"></div><small id="today"></small></div><div id="scenegrid"></div></aside><div id="viewer"></div></div>'+
 '<div id="sheet" hidden><div id="devicePage" hidden><div class="bar"><h2>房间与设备</h2><button data-c="control">全屋控制</button></div><div class="devices">'+['空调','窗帘开度','影音与照明'].map((s,i)=>'<article><h2>'+icon([6,7,2][i])+s+'</h2><div id="'+['ac','curtain','tv'][i]+'"></div></article>').join('')+'</div><article><h2>'+icon(4)+'分区照明</h2><div id="lightgrid"></div></article></div>'+
 '<div id="energyPage" hidden><article><div class="bar"><h2>'+icon(8)+'电量与电费</h2><div class="row"><div class="row pills"><button id="week" class="active">7 天</button><button id="month">30 天</button></div><button id="record">录入账单</button></div></div><div class="metrics" id="totals"></div><small id="source"></small><div class="trend" id="chart"></div></article></div>'+
 '<div id="settingsPage" hidden><article><h2>空间</h2><div class="bar"><div>家具布局<br><small>移动、旋转和调整尺寸</small></div><button data-c="edit">编辑家具</button></div><div class="bar"><div>布局备份<br><small>从全屋控制中导入或导出布局</small></div><button data-c="control">全屋控制</button></div></article>'+
 '<article><h2>连接与数据</h2><div class="bar">Home Assistant<small>未连接 · 仅本机模拟</small></div><div class="bar">网上国网<small>未连接 · 手动录入</small></div><div class="bar">天气与温湿度<small>未接入</small></div><small>户型和账单只保存在此设备。移除应用或清除数据前，请另存布局、原始模型和账单。</small></article>'+
 '<article class="bar"><small id="localstatus"></small><button id="upgradeCheck">检查更新</button></article></div></div>'+
 '<nav aria-label="主导航">'+names.map((n,i)=>'<button data-tab="'+i+'">'+glyphs[i]+n+'</button>').join('')+'</nav>'
 document.body.append(b)
 function tab(index){
  const home=index===0
  el('pageTitle').textContent=home?'我的家':names[index]
  el('stage').inert=!home
  el('stage').style.visibility=home?'visible':'hidden'
  el('sheet').hidden=home;el('viewButtons').hidden=!home
  for(const [i,k] of ['devicePage','energyPage','settingsPage'].entries())el(k).hidden=index!==i+1
  b.querySelectorAll('nav button').forEach((a,i)=>a.setAttribute('aria-current',index===i?'page':'false'))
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
 el('upgradeCheck').onclick=()=>check(true)
 const deviceAdapter={execute:(cmd,arg)=>frame.contentWindow.postMessage({cmd,arg},'*'),preview:detail=>window.dispatchEvent(new CustomEvent('home:local-intent',{detail}))}
 b.onclick=e=>{let t=e.target.closest('[data-tab]');if(t)return tab(+t.dataset.tab);let a=e.target.closest('[data-c]');if(a)deviceAdapter.execute(a.dataset.c,Number(a.dataset.i))}
 window.addEventListener('message',e=>{
  if(e.source!==frame.contentWindow||!e.data)return
  const d=e.data
  if(d.kind==='wide'||d.kind==='back'){
    const wide=d.kind==='wide'
    document.body.classList.toggle('expanded',wide)
    el('stage').inert=!wide&&!el('sheet').hidden
    el('stage').style.visibility=wide||el('sheet').hidden?'visible':'hidden'
    el('sheet').inert=wide
  }
  if(d.kind==='intent')return deviceAdapter.preview(d.payload)
  if(d.kind!=='board')return
  const count=d.lamps+' / '+d.total+' 盏亮灯'
  el('countText').textContent=count
  for(let v of ['iso','plan','clean'])el(v).classList.toggle('active',!!(v==='clean'?d.clean:v==='plan'?d.plan:!d.plan))
  function btn(cmd,i,name,info,on){
   let a=document.createElement('button');a.dataset.c=cmd;a.dataset.i=i
   if(cmd==='scene'){a.innerHTML=icon(i);a.classList.toggle('active',i===d.active)}
   a.append(String(name))
   if(info){let s=document.createElement('span');s.textContent=info+'  ›';if(on)s.className='lit';a.append(s)}
   return a
  }
  el('lightgrid').replaceChildren(...d.zones.map(([name,on],i)=>{let a=btn('zone',i,name);a.prepend(document.createRange().createContextualFragment(icon(4)));a.classList.toggle('on',on);a.setAttribute('aria-pressed',on);return a}))
  el('scenegrid').replaceChildren(...d.scenes.map((s,i)=>btn('scene',i,s)))
  for(let key of ['ac','curtain','tv'])el(key).replaceChildren(...d[key].map((s,i)=>btn(key,i,...s)))
  el('tv').append(btn('control',0,'全屋照明',count,d.lamps),btn('edit',0,'家具布局','编辑'))
 })
 el('viewer').append(frame)
 energyBoard()
}

async function energyBoard(){
 const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
 const today=()=>iso(new Date())
 let records=await local('energy')||{},days=7
 const dlg=document.createElement('dialog')
 dlg.innerHTML='<div class="row"><h2>本机用电记录</h2><button id="cancelBill">关闭</button></div><small>按网上国网的用电日期填写。留空表示未知，同日只更新填写的项目。</small><div class="fields"><label>用电日期<input type="date" id="billDate"></label><label>用电量（度）<input inputmode="decimal" id="billK"></label><label>当日电费（元）<input inputmode="decimal" id="billF"></label><label>账户余额（元）<input inputmode="decimal" id="billB"></label></div><details id="batch"><summary>批量粘贴</summary><small>展开时只保存下方内容。每行依次为 YYYY-MM-DD、用电量、当日电费、余额。用逗号或制表符分隔，缺项留空。请勿填写户号。</small><textarea id="many" rows="5" placeholder="日期,用电量,当日电费,余额"></textarea></details><p id="err" role="alert"></p><div class="row"><button id="deleteDay">删除当日</button><button id="saveBill" class="primary">保存记录</button></div>'
 document.body.append(dlg)
 const exportBtn=document.createElement('button');exportBtn.textContent='导出账单'
 el('record').before(exportBtn)
 exportBtn.onclick=async()=>{
  const rows=Object.keys(records).sort().map(k=>[k,...records[k]].join(','))
  if(!rows.length)return msg('还没有可导出的账单')
  const file=new File([rows.join('\n')],'Energy-'+today()+'.csv',{type:'text/csv'})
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
  try{await local('energy',next);records=next;dlg.close();drawChart()}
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
 el('week').onclick=()=>{days=7;drawChart()}
 el('month').onclick=()=>{days=30;drawChart()}
 function drawChart(){
  el('week').classList.toggle('active',days===7);el('month').classList.toggle('active',days===30)
  const dates=Object.keys(records).sort(),end=dates.at(-1)||today()
  const range=Array.from({length:days},(_,i)=>{let d=new Date(end+'T12:00:00');d.setDate(d.getDate()+i+1-days);return iso(d)})
  const balance=dates.filter(d=>records[d][2]!=null).at(-1)
  const vals=i=>range.map(d=>records[d]?.[i]).filter(v=>v!=null)
  const sum=i=>vals(i).length?vals(i).reduce((a,b)=>a+b,0).toFixed(2):'—'
  el('totals').innerHTML=[['余额 · 元',balance?records[balance][2].toFixed(2):'—'],['已记电量 · 度',sum(0)],['已记电费 · 元',sum(1)],['有电量记录 · 天',vals(0).length+' / '+days]].map(([s,v])=>'<div><small>'+s+'</small><strong>'+v+'</strong></div>').join('')
  el('source').textContent=dates.length?range[0]+' 至 '+end+'　·　本机录入，电费已记 '+vals(1).length+' 天'+(balance?'　·　余额截至 '+balance:''):'网上国网未连接 · 仅在此设备保存，缺失日期不估算'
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
