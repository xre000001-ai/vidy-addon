'use strict';
// Resolve public, stable GDxFiles page references; signed media URLs are never indexed.
function safePage(raw, base){
 try { const u=new URL(raw,base); if(u.protocol!=='https:' || u.hostname!=='gdxfiles.com' || !/^\/file\/(?:(?:pixeldrain|r2)\/)?[A-Za-z0-9]+(?:\/(?:watch|download))?$/.test(u.pathname)) return ''; return u.href; }catch(_){return ''}
}
function pixelPage(body,base){
 for(const m of String(body||'').matchAll(/(?:href|data-url)\s*=\s*["']([^"']+)["']|(\/file\/pixeldrain\/[A-Za-z0-9]+(?:\?[^"'\s<>]+)?)/gi)) {
  const raw=(m[1]||m[2]||'').replace(/&amp;/g,'&');
  const u=safePage(raw,base); if(u && /\/file\/pixeldrain\/[A-Za-z0-9]+(?:\?|$)/i.test(u))return u;
 }
 return '';
}
function pixelDownloadPage(body,base){
 for(const m of String(body||'').matchAll(/(?:href|data-url)\s*=\s*["']([^"']+)["']|(\/file\/pixeldrain\/[A-Za-z0-9]+\/download(?:\?[^"'\s<>]+)?)/gi)) {
  const raw=(m[1]||m[2]||'').replace(/&amp;/g,'&');
  const u=safePage(raw,base); if(u && /\/download(?:\?|$)/i.test(u))return u;
 }
 return '';
}
function r2Page(body,base){
 for(const m of String(body||'').matchAll(/(?:href|data-url)\s*=\s*["']([^"']+)["']|(\/file\/r2\/[A-Za-z0-9]+(?:\?[^"'\s<>]+)?)/gi)) {
  const raw=(m[1]||m[2]||'').replace(/&amp;/g,'&');
  const u=safePage(raw,base); if(u && /\/file\/r2\/[A-Za-z0-9]+(?:\?|$)/i.test(u))return u;
 }
 return '';
}
function r2DownloadPage(body,base){
 for(const m of String(body||'').matchAll(/(?:href|data-url)\s*=\s*["']([^"']+)["']|(\/file\/r2\/[A-Za-z0-9]+\/download(?:\?[^"'\s<>]+)?)/gi)) {
  const raw=(m[1]||m[2]||'').replace(/&amp;/g,'&');
  const u=safePage(raw,base); if(u && /\/file\/r2\/[A-Za-z0-9]+\/download(?:\?|$)/i.test(u))return u;
 }
 return '';
}
function parseTitleMeta(title){
 const t=String(title||'').replace(/&amp;/g,'&').replace(/\s*\|\s*GDxFiles\.Com.*$/i,'').trim();
 const q=(/\b(2160|1080|720|480)p\b/i.exec(t)||[])[1] || (/\b4k\b/i.test(t)?'2160':'0');
 const ep=/\bS0*(\d{1,2})E0*(\d{1,4})(?!\d)(?:[-–]E?0*(\d{1,4}))?/i.exec(t);
 return {filename:t,q:Number(q),season:ep?Number(ep[1]):0,episode:ep?Number(ep[2]):0,episode_end:ep?Number(ep[3]||ep[2]):0};
}
function watchPage(body,base){
 for(const m of String(body||'').matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
  const u=safePage(m[1].replace(/&amp;/g,'&'),base); if(u && /\/watch(?:\?|$)/.test(u))return u;
 }
 return '';
}
function video(body){
 const m=/\b(?:const|let|var)\s+(?:videoUrl|SRC)\s*=\s*("(?:\\.|[^"\\])*")/.exec(String(body||''));
 if(!m)return '';try {const u=new URL(JSON.parse(m[1]));if(u.protocol!=='https:' || !/^[a-z0-9.-]+\.(?:r2\.cloudflarestorage\.com|r2\.dev)$/i.test(u.hostname))return '';return u.href}catch(_){return ''}
}
async function resolve(link,get,ms){
 const page=safePage(link);if(!page)return null;
 const a=await get(page,{ms:Math.min(ms||6000,4000),accept:(body,url)=>!!watchPage(body,url||page)});const watch=watchPage(a&&a.body,(a&&a.url)||page);if(!watch)return null;
 const b=await get(watch,{ms:Math.min(ms||6000,4000),referer:page,accept:body=>!!video(body)});const direct=video(b&&b.body);if(!direct)return null;
 let filename='';try{filename=decodeURIComponent(new URL(direct).pathname.split('/').pop()||'')}catch(_){}
 const q=(/\b(2160|1080|720|480)p\b/i.exec(filename)||[])[1] || (/\b4k\b/i.test(filename)?'2160':'0');
 const ep=/\bS0*(\d{1,2})E0*(\d{1,4})(?!\d)(?:[-–]E?0*(\d{1,4}))?/i.exec(filename);
 return {ok:true,direct,srv:'gdx·watch',size:0,ct:'',unverified:true,q:Number(q),season:ep?Number(ep[1]):0,episode:ep?Number(ep[2]):0,episode_end:ep?Number(ep[3]||ep[2]):0,filename};
}
async function resolveAll(link,get,ms,curlHead,onEach){
 const page=safePage(link);if(!page)return [];
 const t0=Date.now(),budget=Math.max(3000,ms||6000);
 const a=await get(page,{ms:Math.min(budget,4000),accept:(body,url)=>!!(watchPage(body,url||page)||pixelPage(body,url||page)||r2Page(body,url||page))});
 const bodyA=String(a&&a.body||''), urlA=(a&&a.url)||page;
 const metaTitle=(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(bodyA)||[])[1]||'';
 const meta=parseTitleMeta(metaTitle);
 const emit=r=>{if(r&&typeof onEach==='function')Promise.resolve(onEach(r)).catch(()=>{});return r};
 const tasks=[];
 const watch=watchPage(bodyA,urlA);
 if(watch){
  tasks.push((async()=>{
   const b=await get(watch,{ms:Math.max(1500,Math.min(4000,budget-(Date.now()-t0))),referer:page,accept:body=>!!video(body)});
   const direct=video(b&&b.body);if(!direct)return null;
   let filename='';try{filename=decodeURIComponent(new URL(direct).pathname.split('/').pop()||'')}catch(_){}
   const pm=parseTitleMeta(filename||meta.filename);
   return emit({ok:true,direct,srv:'gdx·watch',size:0,ct:'',unverified:true,...pm});
  })());
 }
 const pxPage=pixelPage(bodyA,urlA);
 if(pxPage && typeof curlHead==='function'){
  tasks.push((async()=>{
   const p1=await get(pxPage,{ms:Math.max(1500,Math.min(3500,budget-(Date.now()-t0))),referer:page,accept:body=>!!pixelDownloadPage(body,pxPage)});
   const dl=pixelDownloadPage(p1&&p1.body,(p1&&p1.url)||pxPage) || pxPage.replace(/\/file\/pixeldrain\/([A-Za-z0-9]+)/i,'/file/pixeldrain/$1/download');
   const loc=await curlHead(dl,pxPage,Math.max(1500,Math.min(3500,budget-(Date.now()-t0))));
   const m=/^https:\/\/pixeldrain\.(?:com|dev)\/([du])\/([A-Za-z0-9]+)/i.exec(String(loc||''));
   if(!m)return null;
   const api='https://pixeldrain.com/api/'+(m[1].toLowerCase()==='d'?'filesystem':'file')+'/'+m[2];
   if(!meta.filename)return null;
   return emit({ok:true,direct:api,srv:'gdx·pixeldrain',size:0,ct:'',...meta});
  })());
 }
 const r2p=r2Page(bodyA,urlA);
 if(r2p && typeof curlHead==='function'){
  tasks.push((async()=>{
   const r1=await get(r2p,{ms:Math.max(1500,Math.min(3500,budget-(Date.now()-t0))),referer:page,accept:body=>!!r2DownloadPage(body,r2p)});
   const dl=r2DownloadPage(r1&&r1.body,(r1&&r1.url)||r2p) || r2p.replace(/\/file\/r2\/([A-Za-z0-9]+)/i,'/file/r2/$1/download');
   const loc=await curlHead(dl,r2p,Math.max(1500,Math.min(3500,budget-(Date.now()-t0))));
   let okLoc='';
   try{const lu=new URL(String(loc||''));if(lu.protocol==='https:' && /(?:r2\.cloudflarestorage\.com|r2\.dev|fsldownload\.[a-z.]+|fsl\.[a-z0-9.-]+|workers\.dev)$/i.test(lu.hostname))okLoc=lu.href;}catch(_){}
   if(!okLoc)return null;
   let fn='';try{fn=decodeURIComponent(new URL(okLoc).pathname.split('/').pop()||'')}catch(_){}
   const pm=parseTitleMeta((/\.(?:mkv|mp4|avi|webm)$/i.test(fn)?fn:'')||meta.filename);
   if(!pm.filename)return null;
   return emit({ok:true,direct:okLoc,srv:'gdx·r2',size:0,ct:'',unverified:true,...pm});
  })());
 }
 return (await Promise.all(tasks)).filter(Boolean);
}
module.exports={safePage,watchPage,r2Page,video,resolve,resolveAll};
