// Keep only the app shell. Scores, injuries and betting lines must use the network.
const NAME='tdboard-shell-v2.0.1',base=new URL('./',self.location.href);
const staticURLs=['./','./app.webmanifest','./touch.png','./app-192.png','./app-512.png'].map(s=>new URL(s,base).href);
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const c=await caches.open(NAME);await c.addAll(staticURLs);await self.skipWaiting()
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith('tdboard-shell-')&&k!==NAME)await caches.delete(k);
 await self.clients.claim()
})()));
self.addEventListener('fetch',e=>{
 const r=e.request,u=new URL(r.url);
 if(r.method!=='GET'||u.origin!==base.origin)return;
 const main=r.mode==='navigate'&&(u.pathname===base.pathname||u.pathname===base.pathname+'index.html');
 if(!main&&!staticURLs.slice(1).includes(u.href))return;
 e.respondWith((async()=>{
  const cache=await caches.open(NAME),key=main?staticURLs[0]:u.href;
  try{
   const res=await fetch(r);
   if(res.ok&&!res.redirected&&(!main||res.headers.get('Content-Type')?.includes('text/html')))await cache.put(key,res.clone()).catch(()=>{});
   return res.status>=500?(await cache.match(key))||res:res
  }catch{return (await cache.match(key))||Response.error()}
 })())
});
self.addEventListener('push',e=>{
 let d={};try{d=e.data.json()}catch{}
 e.waitUntil(self.registration.showNotification(d.title||'TD Board',{body:d.body||'Your tracker was updated.',icon:new URL('app-192.png',base).href,tag:d.tag||'tdboard',data:{url:new URL('#tracker',base).href}}))
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 e.waitUntil((async()=>{
  const list=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  let tab=list.find(t=>{const u=new URL(t.url);return u.pathname===base.pathname||u.pathname===base.pathname+'index.html'});
  if(tab){await tab.focus();tab.postMessage('tracker')}
  else await self.clients.openWindow(new URL('#tracker',base).href)
 })())
});
