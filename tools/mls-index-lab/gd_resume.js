'use strict';
// Only take the actual, explicitly-labelled Cloud Resume link when its
// target is a video (or extensionless stream path on a trusted worker host).
// A ZIP/HTML page still goes through the existing resolver.
function find(html, finalPage=false) {
  for (const m of String(html||'').matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    const label=m[3].replace(/<[^>]*>/g,' ');
    if (!(finalPage ? /\b(?:download|cloud|resume)\b/i : /\bcloud\s+resume\s+download\b/i).test(label)) continue;
    try {
      const raw=m[2].replace(/&amp;/gi,'&').replace(/&#0*38;/gi,'&').replace(/&#x0*26;/gi,'&');
      const u=new URL(raw);
      if(u.protocol!=='https:' || !(/^(?:cloud-dl|fast|speed-dl)\.[a-z0-9]+\.workers\.dev$/i.test(u.hostname) || /^east\.aws-eu\.xyz$/i.test(u.hostname)) || u.username || u.password || u.port) continue;
      const path=decodeURIComponent(u.pathname);
      const extM=/\.([a-z0-9]{1,5})$/i.exec(path);
      if (extM && !/^(?:mkv|mp4|m4v|avi|webm)$/i.test(extM[1])) continue;
      if (!extM && !/^\/[a-z0-9_-]{8,}(?:::[a-f0-9]+)?\/[^/]+$/i.test(path)) continue;
      return u.href;
    } catch (_) {}
  }
  return '';
}
module.exports={find};
