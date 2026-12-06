'use strict';
// Experimental pure search only. Does not emit cards or resolve media.
function norm(s) { return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' '); }
// Cache derived title metadata, not stream cards or URLs. Weak keys allow old
// snapshots to be collected after index refresh; title mutation invalidates it.
const META=new WeakMap(), NAMES=new Map();
function nameNorm(name){const k=String(name||'');if(NAMES.has(k))return NAMES.get(k);const v=norm(k);if(NAMES.size>=512)NAMES.delete(NAMES.keys().next().value);NAMES.set(k,v);return v;}
function titleMeta(row){
 const raw=String(row.title||'');const old=META.get(row);if(old && old.raw===raw)return old;
 const title=raw.replace(/^\s*\[(?:PG(?:-13)?|TV-(?:MA|14|PG)|R|NC-17|G|U\/A|UA|A|18\+|16\+|13\+)\]\s*/i,'');
 const candidate=norm(title),base=norm(title.split(/\s*\(?\b(?:19|20)\d{2}\b|\s+S\d{1,2}E\d/i)[0]);
 const val={raw,title,candidate,baseJoined:base.replace(/ /g,'')};META.set(row,val);return val;
}
function matches(row,name,year,type,season,episode,yearTol) {
 // Strip only known classification prefixes; do not discard arbitrary title text.
 const {title,candidate,baseJoined}=titleMeta(row);
 const want=nameNorm(name);
 const joined=want && baseJoined===want.replace(/ /g,'');
 if (!want || !(candidate===want || candidate.startsWith(want+' ') || joined)) return false;
 const tail=joined ? '2020' : candidate.slice(want.length).trim();
 // Short/one-word names must not match unrelated titles sharing the first word.
 if (!/^(?:19\d\d|20\d\d|s\d{1,2}e\d|season\b|dual\b|multi\b|hindi\b|bengali\b|bangla\b|bangali\b|english\b|tamil\b|telugu\b|malayalam\b|kannada\b|korean\b|japanese\b|urdu\b|web\b|download\b|$)/.test(tail)) return false;
 if(type==='movie' && /\b(?:S\d{1,2}(?:E\d{1,4})?|Season\s*\d{1,2})\b/i.test(title))return false;
 const maxYearDiff = Number.isFinite(yearTol) ? yearTol : 1;
 if (type==='movie' && year) {
  const y=(row.title.match(/\b(?:19|20)\d{2}\b/)||[])[0];
  if (y && Math.abs(+y-(+year))>maxYearDiff) return false;
 }
 if(type==='series') {
  const text=String(row.title||'');
  const se=new RegExp('(?:\\bS0*'+Number(season)+'(?=E|\\b)|\\bSeason\\s*0*'+Number(season)+'\\b)','i');
  const hasAnySeason=/\b(?:S\d{1,2}(?:E\d{1,4})?|Season\s*\d{1,2})\b/i.test(text);
  const y=(text.match(/\b(?:19|20)\d{2}\b/)||[])[0];
  // Single-season MLSBD posts (e.g. "Squid Game (2021) Dual Audio ...") omit S01 in the title.
  if(!se.test(text) && !(Number(season)===1 && !hasAnySeason && candidate.startsWith(want+' ') && (!year || !y || Math.abs(+y-(+year))<=1)))return false;
  const ranges=[...text.matchAll(/\bS\d{1,2}E0*(\d{1,3})(?:\s*[-–]\s*E?0*(\d{1,3}))?/gi)];
  const exactLink=(row.sav||[]).some(x=>Number(x.ep)>0 && Number(x.ep_end)>=Number(x.ep) && Number(x.ep)<=Number(episode) && Number(episode)<=Number(x.ep_end));
  if(ranges.length && !ranges.some(m=>+m[1]<=episode && episode<=+(m[2]||m[1])) && !exactLink) return false;
 }
 return true;
}
function find(rows,q){
 const scan=(yearTol)=>{
  const r=[];
  for(const p of rows){
   if(!matches(p,q.name,q.year,q.type,q.season,q.episode,yearTol))continue;
   // Unknown quality stays indexed but is not presented as a verified >=720 stream.
   let sav=(p.sav||[]).filter(x=>x && /^[a-z0-9]+$/i.test(x.id) && [0,720,1080,2160].includes(Number(x.q)));
   if(q.type==='series'){
    // Never select marked links for a different episode. Unknown hints are allowed
    // only when the post names one exact episode; episode-range posts need hints.
    const s=String(p.title||'').match(/\bS\d{1,2}E0*(\d{1,3})(?:\s*[-–]\s*E?0*(\d{1,3}))?/i);
    const hasRange=s && s[2] && +s[2]!==+s[1];
    const seasonOnly=!s && !(p.sav||[]).some(x=>Number(x.ep)>0);
    sav=sav.filter(x=> (Number(x.ep)>0 && Number(x.ep_end)>=Number(x.ep) && Number(x.ep)<=Number(q.episode) && Number(q.episode)<=Number(x.ep_end)) || (Number(x.ep)===Number(q.episode) && !x.ep_end && !hasRange) || (!x.ep && ((s && !hasRange && +s[1]===Number(q.episode)) || seasonOnly)));
   }
   sav=sav.filter(x=>Number(x.q)>0 || q.type==='movie' || (q.type==='series' && !Number(x.ep)) || (q.type==='series' && Number(x.ep)>0 && Number(x.ep_end)>=Number(x.ep) && Number(x.ep)<=Number(q.episode) && Number(q.episode)<=Number(x.ep_end)));
   if(sav.length)r.push({id:p.id,title:p.title,url:p.url,sav});
  }
  return r;
 };
 const primary=scan(1);
 if(primary.length || q.type!=='movie' || !q.year) return primary;
 // Fallback for MLSBD release-year typos (e.g. "The Dark Knight (2011)" for 2008) only when strict pass is empty.
 return scan(3);
}
module.exports={norm,matches,find};
