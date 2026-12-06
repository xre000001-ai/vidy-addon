#!/usr/bin/env python3
"""Experimental resumable MLSBD metadata/mirror-page index, not addon integration."""
import argparse, concurrent.futures, datetime, html, json, re, sqlite3, time, subprocess, random
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse, urlencode
import requests
BASE='https://mlsbd.co'; READER='https://r.jina.ai/'
class Links(HTMLParser):
 def __init__(self): super().__init__(); self.links=[]; self.text=''; self.cur=None
 def handle_starttag(self,tag,attrs):
  if tag=='a':
   a=dict(attrs); self.cur={'url':html.unescape(a.get('href','')),'label':'','context':self.text[-400:]}
 def handle_data(self,data):
  self.text=(self.text+' '+data)[-1000:]
  if self.cur is not None:self.cur['label']+=data
 def handle_endtag(self,tag):
  if tag=='a' and self.cur is not None:
   self.cur['label']=' '.join(self.cur['label'].split());self.links.append(self.cur);self.cur=None

def extract_post(body):
 p=Links();p.feed(body or ''); out=[]
 for a in p.links:
  m=re.search(r'https?://(?:www\.)?(savelinks\.me|joya9links\.com)/view/([A-Za-z0-9]+)',a['url'],re.I)
  if not m:continue
  host=m.group(1).lower(); ident=m.group(2)
  t=a['label']; q=re.search(r'\b(2160|1080|720|480|360)\s*p?\b|\b(4k|uhd)\b',t,re.I)
  em=list(re.finditer(r'(?<![A-Za-z0-9])(?:episode|epi|ep|e)\s*[-_.: ]?\s*0*(\d{1,3})(?:\s*[-–]\s*(?:e|ep)?0*(\d{1,3}))?(?![A-Za-z0-9])',a['context'],re.I))
  out.append({'id':ident,'url':'https://'+host+'/view/'+ident,'label':t,'quality':(int(q.group(1)) if q and q.group(1) else 2160 if q else 0),'episode':int(em[-1].group(1)) if em else 0,'episode_end':int(em[-1].group(2) or em[-1].group(1)) if em else 0})
 return list({x['url']:x for x in out}.values())

def mirror_links(body,base='https://savelinks.me/'):
 p=Links();p.feed(body or '');out=[]
 for a in p.links:
  u=urljoin(base,a['url']);h=(urlparse(u).hostname or '').lower()
  if re.search(r'(^|\.)(?:gdxfiles\.com|gdflix\.[a-z.]+|gdlink\.[a-z.]+|ddflix\.[a-z.]+|multicloudlinks\.[a-z.]+|multidownload\.[a-z.]+|fsldownload\.[a-z.]+|filepress\.[a-z.]+|pixeldrain\.com|hubcloud\.[a-z.]+)$',h):out.append({'url':u,'label':a['label'][:180]})
 return list({x['url']:x for x in out}.values())

PROXIES=[]
MIRROR_PROXIES=[]
TURN=0

def wp(page,before=None):
 global TURN
 q={'per_page':100,'page':page,'_fields':'id,title,link,date,modified,content'}
 if before:q['before']=before
 url=BASE+'/wp-json/wp/v2/posts?'+urlencode(q)
 ua='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'
 def valid(j):
  return isinstance(j,list) and bool(j) and not any(not isinstance(x,dict) or not x.get('id') or not isinstance(x.get('content'),dict) for x in j)
 errors=[]
 # Free proxies are untrusted and ephemeral; only public metadata is requested.
 for i in range(min(15,len(PROXIES))):
  proxy=PROXIES[(TURN+i)%len(PROXIES)]
  try:
   r=subprocess.run(['curl','-fsS','--connect-timeout','6','--max-time','20','--proxy',proxy,'-A',ua,'-H','Accept: application/json',url],capture_output=True,text=True,timeout=22)
   if r.returncode:raise ValueError('proxy fetch failed')
   j=json.loads(r.stdout)
   if not valid(j):raise ValueError('invalid upstream result')
   TURN=(TURN+i+1)%len(PROXIES);return j
  except Exception as e:errors.append(type(e).__name__)
 try:
  r=requests.get(url,headers={'User-Agent':ua,'Accept':'application/json'},timeout=15);r.raise_for_status();j=json.loads(r.text)
  if valid(j):return j
 except Exception as e:errors.append(type(e).__name__)
 r=requests.get(READER+url,headers={'User-Agent':ua},timeout=40);r.raise_for_status();j=json.loads(r.text.split('Markdown Content:',1)[-1].strip())
 if not valid(j):raise ValueError('invalid or empty upstream result')
 return j

def other_pages(body):
 p=Links();p.feed(body or '');out=[]
 for a in p.links:
  u=urljoin(BASE+'/',a['url']);host=(urlparse(u).hostname or '').lower()
  if re.search(r'(^|\.)(?:gdxfiles\.com|gdflix\.[a-z.]+|gdlink\.[a-z.]+|ddflix\.[a-z.]+|multicloudlinks\.[a-z.]+|fsldownload\.[a-z.]+|filepress\.[a-z.]+|pixeldrain\.com|hubcloud\.[a-z.]+|bonghd\.com|driveload\.co|suprafiles\.(?:net|org)|9xplay\.live|openload\.co|streamango\.com|indishare\.me|film2movie\.tv|mlsbd\.bid)$',host):
   # bonghd historically uses x_data as its stable page identifier, not a media token.
   # Do not persist arbitrary query strings that may be signed or session-bound.
   stable_query = ('?' not in u or (host.endswith('.bonghd.com') and re.match(r'^x_data=[A-Za-z0-9%_:+\-=]+$',urlparse(u).query)))
   if u.startswith(('https://','http://')) and stable_query and '#' not in u:out.append({'url':u,'label':a['label'][:180]})
 return list({x['url']:x for x in out}.values())

def savepost(db,p):
 title=html.unescape(p.get('title',{}).get('rendered',''));body=p['content'].get('rendered','');links=extract_post(body)
 # A successful HTTP/JSON response can still contain a blank/challenge body.
 # Retain the last known links rather than silently deleting the index coverage.
 previous=db.execute('SELECT links FROM posts WHERE id=?',(p.get('id'),)).fetchone()
 if previous and not links:
  try:
   old_links=json.loads(previous[0])
   if isinstance(old_links,list) and old_links: links=old_links
  except (ValueError,TypeError): pass
 if not p.get('link') or not p.get('id'):raise ValueError('invalid post')
 if not title.strip():title='[Untitled WP post '+str(p['id'])+']'
 db.execute('INSERT INTO posts VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,date=excluded.date,modified=excluded.modified,links=excluded.links',(p['id'],title,p['link'],p.get('date',''),p.get('modified',''),json.dumps(links,ensure_ascii=False)))
 db.execute('CREATE TABLE IF NOT EXISTS post_other(id INTEGER PRIMARY KEY, links TEXT)')
 other=other_pages(body)
 if not other:
  old=db.execute('SELECT links FROM post_other WHERE id=?',(p['id'],)).fetchone()
  if old:
   try:
    prev=json.loads(old[0])
    if isinstance(prev,list) and prev:other=prev
   except (ValueError,TypeError):pass
 db.execute('INSERT OR REPLACE INTO post_other VALUES(?,?)',(p['id'],json.dumps(other,ensure_ascii=False)))

def fetchmirror(id):
 if id.startswith('joya9links.com/'):
  ident=id.split('/',1)[1];host='joya9links.com'
 else:ident=id;host='savelinks.me'
 if not re.fullmatch(r'[A-Za-z0-9]+',ident):raise ValueError('invalid link-page identifier')
 url='https://'+host+'/view/'+ident
 def parse(body):
  if len(body)<1000 or re.search(r'just a moment|checking your browser|bots not allowed',body,re.I):raise ValueError('challenge or incomplete page')
  links=mirror_links(body,url)
  if not links:raise ValueError('no supported mirror links')
  return links
 try:
  r=requests.get(url,headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36','Referer':BASE+'/'},timeout=8);r.raise_for_status();return parse(r.text)
 except Exception:pass
 mirror_proxies=list(dict.fromkeys(MIRROR_PROXIES+PROXIES))
 for proxy in random.sample(mirror_proxies,min(4,len(mirror_proxies))):
  try:
   r=subprocess.run(['curl','-fsS','--connect-timeout','4','--max-time','7','--proxy',proxy,'-A','Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36','-e',BASE+'/',url],capture_output=True,text=True,timeout=9)
   if r.returncode:continue
   return parse(r.stdout)
  except Exception:pass
 raise ValueError('all mirror fetch paths failed')

def select_mirror_ids(rows,last,attempts,now,limit,retry_seconds=3600,refresh_seconds=86400):
 # Failed/unsupported pages must not occupy every batch and starve later IDs.
 # Do not alter a last-good mirror when a refresh fails.
 # Prioritize 4K (2160) & FHD (1080) sav links, or 1 highest lower quality when neither exists,
 # while preserving unlabeled Watch Online (q=0) links alongside them.
 seen=set();candidates=[];prio={};row_rank={}
 qrank={2160:5,1080:4,720:3,480:2,360:1,0:0}
 for idx,links in enumerate(rows):
  parsed=json.loads(links)
  groups={}
  for l in parsed:
   groups.setdefault((int(l.get('episode',0) or 0),int(l.get('episode_end',0) or 0)),[]).append(l)
  chosen_items=[]
  for grp in groups.values():
   unk=[l for l in grp if int(l.get('quality',0) or 0)==0][:2]
   hi=[l for l in grp if int(l.get('quality',0) or 0) in (2160,1080)]
   if hi: chosen_items.extend(hi+unk)
   elif any(int(l.get('quality',0) or 0)>0 for l in grp):
    chosen_items.append(max((l for l in grp if int(l.get('quality',0) or 0)>0),key=lambda l:qrank.get(int(l.get('quality',0) or 0),0)))
    chosen_items.extend(unk)
   else:
    chosen_items.extend(grp)
  for l in chosen_items:
   key=('joya9links.com/'+l['id']) if 'joya9links.com/' in l.get('url','') else l['id']
   if key in seen:continue
   seen.add(key)
   row_rank[key]=idx
   if key in last and now-last[key]<=refresh_seconds:continue
   if key in attempts and now-attempts[key]<retry_seconds:continue
   q=int(l.get('quality',0) or 0)
   prio[key]=0 if q in (2160,1080) else (1 if q==720 else 2)
   candidates.append(key)
 def sort_key(x):
  att=attempts.get(x,0)
  if att==0:return (0,0,prio.get(x,2),row_rank.get(x,0),last.get(x,0))
  if x not in last:
   tier=0 if row_rank.get(x,0)<500 else 1
   return (1,tier,att,prio.get(x,2),row_rank.get(x,0))
  return (2,0,att,prio.get(x,2),last.get(x,0))
 candidates.sort(key=sort_key)
 return candidates[:max(0,limit)]

def main():
 global PROXIES,MIRROR_PROXIES
 ap=argparse.ArgumentParser();ap.add_argument('--db',default='index.sqlite');ap.add_argument('--pages',type=int,default=2);ap.add_argument('--latest-pages',type=int,default=3);ap.add_argument('--mirror-limit',type=int,default=10);ap.add_argument('--mirror-refresh-days',type=int,default=14);ap.add_argument('--proxy-list');ap.add_argument('--mirror-proxy-pool',help='General proxy candidates for downstream mirror pages only');ap.add_argument('--mirror-only',action='store_true');ap.add_argument('--workers',type=int,default=6);a=ap.parse_args()
 if a.proxy_list:
  with open(a.proxy_list) as f:data=json.load(f)
  PROXIES=[x['proxy'] for x in sorted(data['good'],key=lambda x:x['ms'])]
 if a.mirror_proxy_pool:
  with open(a.mirror_proxy_pool) as f: general=json.load(f)
  if not isinstance(general,list):raise ValueError('invalid mirror proxy pool')
  for node in general:
   value=str(node.get('px','')) if isinstance(node,dict) else ''
   if re.fullmatch(r'(?:https?://|socks5h?://|socks4a?://)?[A-Za-z0-9.:-]+:\d{1,5}',value):
    MIRROR_PROXIES.append(value if '://' in value else 'http://'+value)
 db=sqlite3.connect(a.db);db.executescript('CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY,title TEXT,url TEXT,date TEXT,modified TEXT,links TEXT); CREATE TABLE IF NOT EXISTS mirrors(id TEXT PRIMARY KEY, data TEXT, checked INTEGER); CREATE TABLE IF NOT EXISTS mirror_attempts(id TEXT PRIMARY KEY, attempted INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY,v TEXT);')
 def state(k):
  x=db.execute('SELECT v FROM state WHERE k=?',(k,)).fetchone();return x[0] if x else None
 def setstate(k,v):db.execute('INSERT OR REPLACE INTO state VALUES(?,?)',(k,str(v)))
 if not state('before'):setstate('before',datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S'));setstate('next_page',1);db.commit()
 if not a.mirror_only:
  for lp in range(1,max(1,a.latest_pages)+1):
   try:
    data=wp(lp,None)
    tail=data[-1] if data else None
    tail_same=False
    if tail and tail.get('id'):
     prev_mod=db.execute('SELECT modified FROM posts WHERE id=?',(tail['id'],)).fetchone()
     tail_same=bool(prev_mod and prev_mod[0]==tail.get('modified',''))
    with db:
     for post in data:savepost(db,post)
    print('wp',lp,'latest',len(data),flush=True)
    if tail_same or len(data)<100:break
   except Exception as e:
    print('wp FAILED',lp,type(e).__name__,str(e)[:200],flush=True)
    break
  for i in range(a.pages):
   p=int(state('next_page'))+i;cut=state('before')
   try:
    data=wp(p,cut)
    with db:
     for post in data:savepost(db,post)
     setstate('next_page',p+1)
    print('wp',p,'backfill',len(data),flush=True)
   except Exception as e:
    print('wp FAILED',p,type(e).__name__,str(e)[:200],flush=True)
    break
 last={k:v for k,v in db.execute('SELECT id,checked FROM mirrors')}
 attempts={k:v for k,v in db.execute('SELECT id,attempted FROM mirror_attempts')}
 refresh_sec=max(86400,int(a.mirror_refresh_days)*86400)
 ids=select_mirror_ids((r[0] for r in db.execute("SELECT links FROM posts ORDER BY COALESCE(NULLIF(modified,''), date) DESC")),last,attempts,time.time(),a.mirror_limit,refresh_seconds=refresh_sec)
 with concurrent.futures.ThreadPoolExecutor(max_workers=max(1,min(24,a.workers))) as pool:
  futures={pool.submit(fetchmirror,x):x for x in ids}
  for f in concurrent.futures.as_completed(futures):
   id=futures[f]
   try:
    links=f.result()
    if links:
     with db:db.execute('INSERT OR REPLACE INTO mirrors VALUES(?,?,?)',(id,json.dumps(links,ensure_ascii=False),int(time.time())))
    print('mirror',id,len(links),flush=True)
   except Exception as e:print('mirror FAILED',id,type(e).__name__,flush=True)
   finally:
    with db:db.execute('INSERT OR REPLACE INTO mirror_attempts VALUES(?,?)',(id,int(time.time())))
 print('totals posts',db.execute('SELECT COUNT(*) FROM posts').fetchone()[0],'mirrors',db.execute('SELECT COUNT(*) FROM mirrors').fetchone()[0],'next_page',state('next_page'),'before',state('before'),flush=True);db.close()
if __name__=='__main__':main()
