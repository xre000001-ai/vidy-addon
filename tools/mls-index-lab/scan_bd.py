#!/usr/bin/env python3
"""Bounded, GitHub-AUP-safe upstream reachability check for MLSBD metadata sync.

Checks direct HTTPS access first; only if direct WP REST access is geo-blocked or
challenged does it test a small capped candidate set (<=20, max_workers=4) and
stop immediately once 3 working relays respond. Never mass-scans proxy feeds.
"""
import concurrent.futures, json, os, subprocess, time
import requests

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'
URL = 'https://mlsbd.co/wp-json/wp/v2/posts?per_page=5&_fields=id,title,link,content'
MAX_CANDIDATES = 20
MAX_WORKERS = 4
TARGET_GOOD = 3


def valid_wp_payload(body, code):
 try:
  j = json.loads(body)
  return code == '200' and isinstance(j, list) and len(j) == 5 and all(x.get('id') and isinstance(x.get('content'), dict) for x in j)
 except Exception:
  return False


def check_direct():
 try:
  t = time.time()
  r = subprocess.run(['curl', '-sS', '--connect-timeout', '5', '--max-time', '9', '-A', UA, '-H', 'Accept: application/json', '-w', '\n%{http_code}', URL], capture_output=True, text=True, timeout=11)
  body, code = r.stdout.rsplit('\n', 1)
  if valid_wp_payload(body, code):
   return round((time.time() - t) * 1000)
 except Exception:
  pass
 return None


def load_candidates():
 cands = []
 local_seed = os.path.join(os.path.dirname(__file__) or '.', '../../mls_px_bd.json')
 if os.path.exists(local_seed):
  try:
   with open(local_seed, encoding='utf-8') as f:
    raw = json.load(f)
   items = raw.get('good', raw) if isinstance(raw, dict) else raw
   for x in (items if isinstance(items, list) else []):
    px = x.get('proxy') or x.get('px') if isinstance(x, dict) else x
    if isinstance(px, str) and ':' in px:
     cands.append(px if '://' in px else 'http://' + px)
  except Exception:
   pass
 if len(cands) < MAX_CANDIDATES:
  try:
   r = requests.get('https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/countries/BD/data.json', timeout=10)
   r.raise_for_status()
   for x in r.json():
    if x.get('protocol') in ('http', 'socks4', 'socks5') and isinstance(x.get('proxy'), str):
     cands.append(x['proxy'])
     if len(cands) >= MAX_CANDIDATES * 2:
      break
  except Exception as e:
   print('source error', type(e).__name__, flush=True)
 return list(dict.fromkeys(cands))[:MAX_CANDIDATES]


def scan(p):
 try:
  t = time.time()
  r = subprocess.run(['curl', '-sS', '--connect-timeout', '5', '--max-time', '9', '--proxy', p, '-A', UA, '-H', 'Accept: application/json', '-w', '\n%{http_code}', URL], capture_output=True, text=True, timeout=11)
  body, code = r.stdout.rsplit('\n', 1)
  if valid_wp_payload(body, code):
   return {'proxy': p, 'ms': round((time.time() - t) * 1000), 'count': 5}
 except Exception:
  pass
 return None


def main():
 direct_ms = check_direct()
 if direct_ms is not None:
  with open('bd-results.json', 'w', encoding='utf-8') as f:
   json.dump({'candidates': 0, 'direct': True, 'direct_ms': direct_ms, 'good': []}, f, indent=2)
  print('DIRECT OK ms', direct_ms, flush=True)
  return

 ls = load_candidates()
 print('candidate count', len(ls), flush=True)
 out = []
 with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
  it = iter(ls)
  inflight = {}
  for _ in range(min(MAX_WORKERS, len(ls))):
   p = next(it, None)
   if p is not None:
    inflight[ex.submit(scan, p)] = p
  while inflight:
   done, _ = concurrent.futures.wait(inflight, return_when=concurrent.futures.FIRST_COMPLETED)
   for fut in done:
    inflight.pop(fut, None)
    x = fut.result()
    if x:
     out.append(x)
     print('VALID', len(out), 'ms', x['ms'], flush=True)
    if len(out) < TARGET_GOOD:
     nxt = next(it, None)
     if nxt is not None:
      inflight[ex.submit(scan, nxt)] = nxt
   if len(out) >= TARGET_GOOD:
    for fut in inflight:
     fut.cancel()
    break
 with open('bd-results.json', 'w', encoding='utf-8') as f:
  json.dump({'candidates': len(ls), 'direct': False, 'good': out}, f, indent=2)
 print('DONE', len(out), '/', len(ls), flush=True)


if __name__ == '__main__':
 main()
