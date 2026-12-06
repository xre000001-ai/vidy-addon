'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
test('419 DT provider section and runtime integration boundaries remain intact in server.js',()=>{
 const current=fs.readFileSync(path.join(root,'server.js'),'utf8');
 const begin=current.indexOf('const DT_API = '),end=current.indexOf('// ---------- ToonWorld + RareToons',begin);
 a(begin>0&&end>begin,'DT provider section must remain cleanly bounded in server.js');
 a(current.slice(begin,end).includes("require('./tools/deadtoons-index/runtime.cjs')"));
});
test('419 DT automation: shared catalog, consistent snapshot inputs, bounded four-slice work and one data-only publisher',()=>{
 const workflow=fs.readFileSync(path.join(root,'.github/workflows/dt-index.yml'),'utf8'),publisher=fs.readFileSync(path.join(root,'tools/deadtoons-index/publish.cjs'),'utf8');
 for(const text of ['schedule:','push:','workflow_dispatch:','ref: deadtoons-index','needs.prepare.outputs.data_sha','name: dt-plan','pattern: dt-slice-*','--want=2 --concurrency=6','--slices=4','cli.cjs publish','cancel-in-progress: false'])a(workflow.includes(text),text);
 a(!workflow.includes('--publish'));a(!publisher.includes('HEAD:main'));a(!publisher.includes('--force'));a(publisher.includes("HEAD:refs/heads/"));a(workflow.includes('GH_TOKEN:'));
});
test('419 DT-only valid old data and both mirrors survive normalization, with truthful coverage',()=>{
 const C=require('../deadtoons-index/core.cjs'),rows=C.load(root),m=C.manifest(rows,{complete:false,shows:[]});a.equal(m.n,15810);a.equal(m.units.indexed,9070);a.equal(m.units.total,null);a.equal(m.slugs.length,1408);a(Object.values(rows).flat().some(r=>r[2]===0));a(Object.values(rows).flat().some(r=>r[2]===1));
});
require('../deadtoons-index/index.test.cjs');
require('../deadtoons-index/regression.test.cjs');
require('../deadtoons-index/addon.test.cjs');
require('../deadtoons-index/pipeline.test.cjs');
test('419 DT resolution preservation: media/link resolver, identity/episode/card/header/audio helpers remain present',()=>{
 const {namedFunction}=require('./extract.cjs'),current=fs.readFileSync(path.join(root,'server.js'),'utf8');
 for(const name of ['dtFileProof','dtDlCands','dtRowsToLinks','dtTitleOk','dtAudio','dtEmbedHls','dtUnpackJs','dtJson','dtJsonPost']){
  const src=namedFunction(current,name);a(src.includes('function '+name),name);
 }
});

require('../deadtoons-index/contracts-420.test.cjs');
require('../deadtoons-index/runtime-deadline-420.test.cjs');
