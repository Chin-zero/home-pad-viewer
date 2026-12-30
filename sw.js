const prefix='home-pad-viewer-',rev=prefix+'1.10.3'
const files=['./','./controls.js','./app.js','./icon.svg','./manifest.webmanifest']
self.oninstall=e=>e.waitUntil((async()=>{
  const c=await caches.open(rev)
  await c.addAll(files.map(p=>new Request(new URL(p,self.registration.scope),{cache:'reload'})))
})())
self.onactivate=e=>e.waitUntil((async()=>{
  for(const k of await caches.keys())if(k.startsWith(prefix)&&k!==rev)await caches.delete(k)
  await self.clients.claim()
})())
self.onmessage=e=>{if(e.data==='upgrade')e.waitUntil(self.skipWaiting())}
self.onfetch=e=>{
 if(e.request.method!=='GET'||!e.request.url.startsWith(self.registration.scope))return
 if(e.request.url.startsWith(self.registration.scope+'checks/'))return
 const key=e.request.mode==='navigate'?self.registration.scope:e.request
 e.respondWith(caches.open(rev).then(c=>c.match(key)).then(r=>r||fetch(e.request)))
}