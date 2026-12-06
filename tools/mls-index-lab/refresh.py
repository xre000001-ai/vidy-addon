#!/usr/bin/env python3
"""Resumable modified-time sweep; never advances high-water mark on failure."""
import argparse, datetime, json, random, sqlite3, subprocess
from urllib.parse import urlencode
import requests
from indexer import savepost
FMT='%Y-%m-%dT%H:%M:%S'
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'
def main():
 p=argparse.ArgumentParser();p.add_argument('--db',required=True);p.add_argument('--proxy-list',required=True);p.add_argument('--max-pages',type=int,default=10);a=p.parse_args()
 with open(a.proxy_list) as f:pdata=json.load(f)
 proxies=[x['proxy'] for x in pdata.get('good',[])];direct_ok=bool(pdata.get('direct'));db=sqlite3.connect(a.db)
 db.executescript('CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY,title TEXT,url TEXT,date TEXT,modified TEXT,links TEXT); CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY,v TEXT);')
 def get(k):
  r=db.execute('SELECT v FROM state WHERE k=?',(k,)).fetchone();return r[0] if r else None
 def put(k,v):db.execute('INSERT OR REPLACE INTO state VALUES(?,?)',(k,str(v)))
 cut=get('refresh_cut');start=get('refresh_from');page=int(get('refresh_page') or '1')
 if not cut:
  now=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)-datetime.timedelta(minutes=5)
  prev=get('refresh_watermark');start=((datetime.datetime.strptime(prev,FMT) if prev else now-datetime.timedelta(days=7))-datetime.timedelta(days=2)).strftime(FMT);cut=now.strftime(FMT);page=1
  with db:put('refresh_from',start);put('refresh_cut',cut);put('refresh_page',1)
 print('refresh range',start,'to',cut,'page',page,flush=True)
 def valid_rows(j):
  return isinstance(j,list) and not any(not isinstance(x,dict) or not x.get('id') or not isinstance(x.get('content'),dict) or not x.get('link') or not isinstance(x.get('title'),dict) for x in j)
 for _ in range(max(0,a.max_pages)):
  q={'per_page':100,'page':page,'orderby':'modified','order':'asc','modified_after':start,'modified_before':cut,'_fields':'id,title,link,date,modified,content'};url='https://mlsbd.co/wp-json/wp/v2/posts?'+urlencode(q);result=None
  if direct_ok:
   try:
    r=requests.get(url,headers={'User-Agent':UA,'Accept':'application/json'},timeout=20)
    if r.status_code==400 and page>1 and 'rest_post_invalid_page_number' in r.text:result=[]
    else:
     r.raise_for_status();j=json.loads(r.text)
     if valid_rows(j):result=j
   except Exception:pass
  if result is None:
   for proxy in random.sample(proxies,min(12,len(proxies))):
    try:
     r=subprocess.run(['curl','-sS','--connect-timeout','5','--max-time','18','--proxy',proxy,'-A',UA,'-H','Accept: application/json','-w','\n%{http_code}',url],capture_output=True,text=True,timeout=20)
     body,status=r.stdout.rsplit('\n',1);j=json.loads(body)
     if status=='400' and page>1 and isinstance(j,dict) and j.get('code')=='rest_post_invalid_page_number':result=[];break
     if status!='200' or not valid_rows(j):continue
     result=j;break
    except Exception:pass
  if result is None:
   fallbacks=('https://r.jina.ai/'+url,) if direct_ok else (url,'https://r.jina.ai/'+url)
   for target in fallbacks:
    try:
     r=requests.get(target,headers={'User-Agent':UA,'Accept':'application/json'},timeout=25)
     if r.status_code==400 and page>1 and 'rest_post_invalid_page_number' in r.text:result=[];break
     r.raise_for_status()
     raw=r.text.split('Markdown Content:',1)[-1].strip() if target.startswith('https://r.jina.ai/') else r.text
     j=json.loads(raw)
     if valid_rows(j):result=j;break
    except Exception:pass
  if result is None:print('refresh failed page',page,'watermark preserved',flush=True);break
  with db:
   for post in result:savepost(db,post)
   if len(result)<100:
    put('refresh_watermark',cut);db.execute("DELETE FROM state WHERE k IN ('refresh_from','refresh_cut','refresh_page')")
   else:put('refresh_page',page+1)
  print('refresh page',page,'rows',len(result),flush=True)
  if len(result)<100:print('refresh completed',cut,flush=True);break
  page+=1
 db.close()
if __name__=='__main__':main()
