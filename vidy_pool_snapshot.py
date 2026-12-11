#!/usr/bin/env python3
# Fetch the live first-app pool snapshot and write the files into the deploy tree.
# Usage: vidy_pool_snapshot.py [base_url] [key] [tree_dir]
import base64, json, os, sys
import urllib.request
base = (sys.argv[1] if len(sys.argv) > 1 else 'https://64e6cb3acd3c-vidy-addon-74c7d3f5d2.baby-beamup.club').rstrip('/')
key = sys.argv[2] if len(sys.argv) > 2 else 'vidy-snap-464'
tree = sys.argv[3] if len(sys.argv) > 3 else '/home/user/vidy-458-rebuild'
req = urllib.request.Request(base + '/_pool?key=' + key, headers={'User-Agent': 'deploy-snapshot'})
with urllib.request.urlopen(req, timeout=60) as r:
    d = json.load(r)
out = {}
for rel, b64 in (d.get('files') or {}).items():
    dst = os.path.join(tree, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    raw = base64.b64decode(b64)
    with open(dst, 'wb') as f:
        f.write(raw)
    out[rel] = len(raw)
print(json.dumps({'fetched_at': d.get('at'), 'files': out}, indent=1))
