// Game Royale – Offline-Unterstützung
// Eigene Dateien: erst Netzwerk (damit Updates sofort ankommen), ohne Internet aus dem Speicher.
// Schriften von Google: aus dem Speicher, im Hintergrund aktualisiert. Live-Verbindung (/api) nie zwischenspeichern.
const CACHE='game-royale-v2';
const CORE=['./','./index.html','./app.js','./manifest.webmanifest','./icon-192.png','./icon-512.png','./apple-touch-icon.png','./vendor/qrcode.js','./data.js'];

self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});

self.addEventListener('fetch',e=>{
  const req=e.request,url=new URL(req.url);
  if(req.method!=='GET'||url.pathname.startsWith('/api/'))return;
  if(url.origin===location.origin){
    e.respondWith(fetch(req).then(res=>{
      if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(req,copy))}
      return res;
    }).catch(async()=>(await caches.match(req,{ignoreSearch:true}))||(req.mode==='navigate'?caches.match('./index.html'):Response.error())));
    return;
  }
  if(url.hostname==='fonts.googleapis.com'||url.hostname==='fonts.gstatic.com'){
    e.respondWith(caches.open(CACHE).then(async c=>{
      const hit=await c.match(req);
      const net=fetch(req).then(res=>{if(res.ok||res.type==='opaque')c.put(req,res.clone());return res}).catch(()=>hit);
      return hit||net;
    }));
  }
});
