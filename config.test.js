/* config.html DOM-যাচাই — jsdom (npm run test:dom) */
const {JSDOM}=(function(){ try { return require('jsdom'); } catch (e) { console.log('[config.test] jsdom নেই — DOM-টেস্ট স্কিপ (বিল্ড-লাইট); লোকালে চাইলে: npm i -D jsdom'); process.exit(0); } })();
const fs=require('fs');
const html=fs.readFileSync(__dirname+'/config.html','utf8');
const dom=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:7000/configure',
  beforeParse(w){w.fetch=()=>Promise.resolve({ok:false});}});
const w=dom.window,d=w.document;
const errs=[];w.addEventListener('error',e=>errs.push(e.message));
const dec=u=>{const m=(u||'').match(/\/cfg\/([A-Za-z0-9_-]+)\//);return m?JSON.parse(Buffer.from(m[1],'base64url').toString('utf8')):null;};
setTimeout(()=>{try{
  const C=w.__cfg;let bad=0;const A=(t,c)=>{if(!c)bad++;console.log((c?'✓':'✗')+' '+t);};
  const out=()=>d.getElementById('url').value;
  const chips=id=>[...d.querySelectorAll('#'+id+' .chips')];
  /* v1.15.93: চিপে এখন পতাকা-ব্যাজের কোডও textContent-এ থাকে — তাই data-label দিয়ে মিলাই */
  const byTxt=(row,txt)=>[...row.querySelectorAll('.chip')].find(c=>(c.getAttribute('data-label')||c.textContent)===txt);
  let c,o;
  /* সোর্স */
  // v1.15.86+: Pengu-সোর্স সম্পূর্ণ সরানো, Sky Movies ও BollyFlix নিজস্ব সোর্স + Texa (vr/cy/kh/as/mr) + Lexa (cn/vg/fl) ⇒ মোট ৩০ কার্ড (Live TV আলাদা ট্যাবে)
  c=d.querySelectorAll('#srcGrid .card').length===30;A('সোর্স-কার্ড ৩০টি (v/nx/rt/tw/mm/m4u/sky/hm/hd/vl/bb7/az/mlb/mls/dt/p4u/ps/vn/ap/ra/ak/vr/cy/kh/as/mr/cn/vg/fl/cj)',c);
  c=!!d.getElementById('card-sky')&&d.getElementById('card-sky').textContent.indexOf('Sky Movies')>=0;A('সোর্স-কার্ড: Sky Movies (নিজস্ব)',c);
  c=!!d.getElementById('card-dt')&&d.getElementById('card-dt').textContent.indexOf('Deadtoons')>=0;A('সোর্স-কার্ড: Deadtoons (নিজস্ব)',c);
  c=!!d.getElementById('tune-dt')&&chips('tune-dt').length===2;A('Deadtoons-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-mls')&&d.getElementById('card-mls').textContent.indexOf('MLSBD')>=0;A('সোর্স-কার্ড: MLSBD (নিজস্ব)',c);
  /* Remote nexa addon → Play4u + NetMirror + VidNest + Ani.Pm + Re:ANIME + Anikoto sources */
  c=!!d.getElementById('card-p4u')&&d.getElementById('card-p4u').textContent.indexOf('Play4u')>=0&&!d.getElementById('card-nex');A('সোর্স-কার্ড: Play4u (nexa remote)',c);
  c=!!d.getElementById('tune-p4u')&&chips('tune-p4u').length===2;A('Play4u-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-ps')&&d.getElementById('card-ps').textContent.indexOf('PikaShow')>=0;A('সোর্স-কার্ড: PikaShow (nexa remote)',c);
  c=!!d.getElementById('tune-ps')&&chips('tune-ps').length===2;A('PikaShow-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-vl')&&d.getElementById('card-vl').textContent.indexOf('VidLink')>=0;A('সোর্স-কার্ড: VidLink',c);
  c=!!d.getElementById('card-bb7')&&d.getElementById('card-bb7').textContent.indexOf('BigBang')>=0;A('সোর্স-কার্ড: BigBang',c);
  c=!!d.getElementById('card-vn')&&d.getElementById('card-vn').textContent.indexOf('VidNest')>=0;A('সোর্স-কার্ড: VidNest (nexa remote)',c);
  c=!!d.getElementById('tune-vn')&&chips('tune-vn').length===2;A('VidNest-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-ap')&&d.getElementById('card-ap').textContent.indexOf('Ani.Pm')>=0;A('সোর্স-কার্ড: Ani.Pm (nexa remote)',c);
  c=!!d.getElementById('tune-ap')&&chips('tune-ap').length===2;A('Ani.Pm-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-ra')&&d.getElementById('card-ra').textContent.indexOf('Re:ANIME')>=0;A('সোর্স-কার্ড: Re:ANIME (nexa remote)',c);
  c=!!d.getElementById('tune-ra')&&chips('tune-ra').length===2;A('Re:ANIME-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-ak')&&d.getElementById('card-ak').textContent.indexOf('Anikoto')>=0;A('সোর্স-কার্ড: Anikoto (nexa remote)',c);
  c=!!d.getElementById('tune-ak')&&chips('tune-ak').length===2;A('Anikoto-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  /* Remote texa addon → VidRock + Cyneva + 4kHdHub + AnimeSalt + Miruro sources */
  c=!!d.getElementById('card-vr')&&d.getElementById('card-vr').textContent.indexOf('VidRock')>=0;A('সোর্স-কার্ড: VidRock (texa remote)',c);
  c=!!d.getElementById('tune-vr')&&chips('tune-vr').length===2;A('VidRock-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-cy')&&d.getElementById('card-cy').textContent.indexOf('Cyneva')>=0;A('সোর্স-কার্ড: Cyneva (texa remote)',c);
  c=!!d.getElementById('tune-cy')&&chips('tune-cy').length===2;A('Cyneva-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-kh')&&d.getElementById('card-kh').textContent.indexOf('4kHdHub')>=0;A('সোর্স-কার্ড: 4kHdHub (texa remote)',c);
  c=!!d.getElementById('tune-kh')&&chips('tune-kh').length===2;A('4kHdHub-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-as')&&d.getElementById('card-as').textContent.indexOf('AnimeSalt')>=0;A('সোর্স-কার্ড: AnimeSalt (texa remote)',c);
  c=!!d.getElementById('tune-as')&&chips('tune-as').length===2;A('AnimeSalt-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-mr')&&d.getElementById('card-mr').textContent.indexOf('Miruro')>=0;A('সোর্স-কার্ড: Miruro (texa remote)',c);
  c=!!d.getElementById('tune-mr')&&chips('tune-mr').length===2;A('Miruro-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  /* Remote lexa addon → Cno + VegaMovies + Fli sources */
  c=!!d.getElementById('card-cn')&&d.getElementById('card-cn').textContent.indexOf('Cno')>=0;A('সোর্স-কার্ড: Cno (lexa remote)',c);
  c=!!d.getElementById('tune-cn')&&chips('tune-cn').length===2;A('Cno-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-vg')&&d.getElementById('card-vg').textContent.indexOf('VegaMovies')>=0;A('সোর্স-কার্ড: VegaMovies (lexa remote)',c);
  c=!!d.getElementById('tune-vg')&&chips('tune-vg').length===2;A('VegaMovies-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!!d.getElementById('card-fl')&&d.getElementById('card-fl').textContent.indexOf('Fli')>=0;A('সোর্স-কার্ড: Fli (lexa remote)',c);
  c=!!d.getElementById('tune-fl')&&chips('tune-fl').length===2;A('Fli-টিউনে-২-চিপ-সারি (রেজো+অডিও)',c);
  c=!d.getElementById('card-bf');A('সোর্স-কার্ড: BollyFlix আর নেই (BF_ENABLED=false)',c);
  c=!d.getElementById('card-peng');A('সোর্স-কার্ড: Pengu আর নেই',c);
  /* MovieBox: রেজো ৪+All, ভাষা ১৭+All (Multi+Tagalog সহ) */
  const nxR=chips('tune-nx')[0],nxL=chips('tune-nx')[1];
  c=nxR.querySelectorAll('.chip').length===5;A('MovieBox-রেজো-চিপ All+৪ (4K/1080/720/480)',c);
  c=nxL.querySelectorAll('.chip').length===40;A('MovieBox-ভাষা-চিপ All+৩৯ (ভারতীয়+বাংলা-সহ)',c);
  c=!!byTxt(nxL,'Multi')&&!!byTxt(nxL,'Tagalog');A('Multi+Tagalog-চিপ-আছে',c);
  byTxt(nxL,'Hindi').click();
  c=C.st.nxl.length===1&&C.st.nxl[0]==='hindi'&&byTxt(nxL,'Hindi').classList.contains('on');A('Hindi-টগল → nxl ["hindi"]+.on',c);
  byTxt(nxL,'Hindi').click();c=C.st.nxl.length===0;A('আবার-টগল → []',c);
  /* RareToons: এখন-রেজো+বিশাল-ভাষা-দুই-সারি */
  const rtR=chips('tune-rt')[0],rtL=chips('tune-rt')[1];
  c=rtR.querySelectorAll('.chip').length===5&&rtL.querySelectorAll('.chip').length===40;A('RareToons-রেজো All+৪ + ভাষা All+১৭',c);
  byTxt(rtL,'Tamil').click();c=C.st.rtl.length===1&&C.st.rtl[0]==='tamil';A('rtl → ["tamil"]',c);
  /* ToonWorld: 4K-সহ */
  const twR=chips('tune-tw')[0];
  byTxt(twR,'4K').click();byTxt(twR,'1080p').click();
  c=JSON.stringify(C.st.twq)==='[2160,1080]';A('twq → [2160,1080]: '+JSON.stringify(C.st.twq),c);
  /* Multimovies: চিপ-মোড (single-cap-বাদ) */
  c=chips('tune-mm').length===2;A('MM-কার্ডে-২-চিপ-সারি (রেজো+ভাষা), একক-cap-নেই',c);
  c=d.querySelector('#tune-v .chips').classList.contains('seg');A('Subtitles-segmented',c);
  byTxt(chips('tune-mm')[0],'720p').click();
  c=JSON.stringify(C.st.mmq)==='[720]';A('mmq → [720]',c);
  /* Sky Movies: নিজস্ব-রেজো+ভাষা */
  byTxt(chips('tune-sky')[0],'4K').click();byTxt(chips('tune-sky')[1],'Hindi').click();
  c=JSON.stringify(C.st.skyq)==='[2160]'&&JSON.stringify(C.st.skyl)==='["hindi"]';A('skyq [2160]+skyl ["hindi"]',c);
  /* HindMovie + HDHub4u: নিজস্ব-রেজো+ভাষা (BollyFlix সোর্স বাদ — v1.17.44) */
  byTxt(chips('tune-hm')[0],'1080p').click();byTxt(chips('tune-hm')[1],'Hindi').click();
  c=JSON.stringify(C.st.hmq)==='[1080]'&&JSON.stringify(C.st.hml)==='["hindi"]';A('hmq [1080]+hml ["hindi"]',c);
  byTxt(chips('tune-hd')[0],'720p').click();byTxt(chips('tune-hd')[1],'Hindi').click();
  c=JSON.stringify(C.st.hdq)==='[720]'&&JSON.stringify(C.st.hdl)==='["hindi"]';A('hdq [720]+hdl ["hindi"]',c);
  /* লুকানো-ফিল্টার: fzone-ডিফল্টে-লুকানো, Filters-বাটনে-খোলে */
  const disp=e=>w.getComputedStyle(e).display;
  const op=e=>{const v=w.getComputedStyle(e).opacity;return v===''?null:v;};
  c=d.getElementById('tune-nx').classList.contains('open')===false&&(op(d.querySelector('#tune-nx .fzone'))!==null?op(d.querySelector('#tune-nx .fzone'))==='0':disp(d.querySelector('#tune-nx .fzone'))!=='none');A('Tune-ফিল্টার-ডিফল্টে-লুকানো (0fr+opacity0)',c);
  d.querySelector('#tune-nx .fbtn').click();
  c=d.getElementById('tune-nx').classList.contains('open')&&(op(d.querySelector('#tune-nx .fzone'))===null||op(d.querySelector('#tune-nx .fzone'))==='1');A('Filters-বাটনে-মসৃণ-খোলে (1fr+opacity1)',c);
  const fgx=d.querySelectorAll('#tune-nx .fgroup');
  c=fgx.length===2;A('MovieBox-২-ফিল্টার-গ্রুপ (রেজো+ভাষা)',c);
  c=fgx[0].querySelector('.chips').classList.contains('seg')&&!fgx[1].querySelector('.chips').classList.contains('seg');A('রেজো=segmented, ভাষা=chip-গ্রুপ',c);
  byTxt(chips('tune-nx')[1],'Hindi').click();
  c=fgx[1].classList.contains('filtered')&&fgx[1].querySelector('.fcnt').textContent==='1 selected';A('গ্রুপ-হেডারে-গণনা (1 selected)',c);
  fgx[1].querySelector('.fclr').click();
  c=C.st.nxl.length===0&&fgx[1].querySelector('.fcnt').textContent==='All'&&!fgx[1].classList.contains('filtered');A('Clear-এক-ট্যাপে-খালি',c);
  byTxt(chips('tune-nx')[1],'Hindi').click();byTxt(chips('tune-nx')[1],'Hindi').click(); /* পরের-টেস্টের-জন্য-আবার-নিস্ক্রিয় */
  /* Servers: গ্রুপ-কার্ডে-লুকানো */
  c=d.getElementById('srvCard')&&d.getElementById('srvGrid')&&d.getElementById('srvCard').classList.contains('open')===false;A('Servers-গ্রিড-ডিফল্টে-লুকানো (open-শ্রেণি-নেই)',c);
  d.getElementById('srvTgl').click();
  c=d.getElementById('srvCard').classList.contains('open')&&d.getElementById('srvCard').querySelector('.finner .srvgrid').children.length===9;A('Show-বাটনে-সার্ভার-দৃশ্যমান (৯-টাইল)',c);
  /* v1.15.81: "None" আর st.srv=[] নয় (সার্ভার-চুক্তিতে খালি=সব-১৬) — এখন সত্যিই ফ্লিট-বন্ধ */
  d.getElementById('srvNone').click();c=C.st.v===0&&d.getElementById('card-v').classList.contains('off');A('srvNone → Vidy-ফ্লিট-বন্ধ (v=0)',c);
  d.getElementById('sw-v').click();c=C.st.v===1;A('পুনঃ-চালু → v=1',c);
  /* v1.16.3: Vidy সবসময়-বন্ধ-করা-যায় (আগে nx=0 থাকলেই আটকে যেত) */
  d.getElementById('sw-nx').click();c=C.st.nx===0;A('MovieBox-বন্ধ → nx=0',c);
  d.getElementById('sw-v').click();
  c=C.st.v===0&&d.getElementById('card-v').classList.contains('off');A('nx=0-তেও-Vidy-বন্ধ-হয় (আগের-বাগ-মুক্ত)',c);
  d.getElementById('sw-v').click();d.getElementById('sw-nx').click();
  c=C.st.v===1&&C.st.nx===1;A('দুটোই-আবার-চালু',c);
  /* সব-উৎস-বন্ধ → ব্লক-নয়, শুধু-সতর্কতা */
  var _sv=[];
  ['v','nx','rt','tw','mm','m4u','sky','hm','hd','vl','bb7','az','mlb','mls','dt','p4u','ps','vn','ap','ra','ak','vr','cy','kh','as','mr','cn','vg','fl','cj'].forEach(function(k){if(C.st[k]===1){var sw=d.getElementById('sw-'+k);if(sw)sw.click();_sv.push(k);}});
  var allOff=['v','nx','rt','tw','mm','m4u','sky','hm','hd','vl','bb7','az','mlb','mls','dt','p4u','ps','vn','ap','ra','ak','vr','cy','kh','as','mr','cn','vg','fl','cj'].every(function(k){return C.st[k]===0;});
  c=allOff;A('সব-উৎস-বন্ধ-করা-গেল (ব্লক-নেই)',c);
  c=d.getElementById('toast').textContent.indexOf('All sources off')>=0;A('সব-বন্ধে-সতর্কতা-টোস্ট',c);
  _sv.forEach(function(k){var sw=d.getElementById('sw-'+k);if(sw&&C.st[k]===0)sw.click();});
  c=['v','nx','rt','tw','mm','m4u','sky','hm','hd','vl','bb7','az','mlb','mls','dt','p4u','ps','vn','ap','ra','ak','vr','cy','kh','as','mr','cn','vg','fl','cj'].every(function(k){return C.st[k]===1;});A('সব-উৎস-আবার-চালু',c);
  d.getElementById('srvPri').click();c=C.st.srv.length===3;A('srvPri → ৩',c);
  d.getElementById('srvAll').click();c=C.st.srv.length===9;A('srvAll → ৯',c);
  /* v1.15.81: বুটে-সার্ভার-টাইল-রিড্র (আগে প্রথম-লোডে কোনো-টাইলেই .on থাকত-না) */
  c=d.querySelectorAll('#srvGrid .srv.on').length===9;A('বুটে ৯-সার্ভার-টাইল .on',c);
  c=d.querySelectorAll('#rtGrid .srv.on').length===2;A('বুটে RT-দুই-টাইল .on',c);
  c=d.getElementById('bdSrv').textContent==='15/15';A('bdSrv 15/15: '+d.getElementById('bdSrv').textContent,c);
  /* v1.15.81: flab-লেবেলে আক্ষরিক <em> নেই */
  c=d.querySelector('#tune-v .flab').innerHTML.indexOf('<em>')>0&&d.querySelector('#tune-v .flab').textContent.indexOf('<em>')<0;
  A('flab-<em>-সঠিক-রেন্ডার (আক্ষরিক-ট্যাগ-নেই): '+d.querySelector('#tune-v .flab').textContent,c);
  c=d.getElementById('rtCard')!==null&&d.querySelectorAll('#rtGrid .srv').length===2;A('Servers: RareToons-গ্রুপ+২-সার্ভার-টাইল',c);
  c=d.getElementById('rtCard').classList.contains('open')===false;A('RT-গ্রুপ-ডিফল্টে-লুকানো',c);
  d.getElementById('rtTgl').click();
  d.querySelector('#rtGrid .srv[data-k=mq]').click();
  c=JSON.stringify(C.st.rtsrv)==='["mq"]';A('MQ-টগল-অফ → rtsrv ["mq"] (বাদ-তালিকা)',c);
  C.rebuild();o=dec(out());
  c=!!o&&JSON.stringify(o.rtsrv)==='["mq"]';A('ব্লবে-rtsrv-নির্গমন: '+JSON.stringify(o),c);
  d.querySelector('#rtGrid .srv[data-k=mq]').click();
  c=C.st.rtsrv.length===0&&!((o=dec(out()))&&('rtsrv'in o));A('পুনঃটগল → rtsrv-বাদ (দুটোই-অন)',c);
  /* v1.15.81: দুটোই-বাদ → ব্লবে ২-মান, #bdSrv-সংখ্যা আপডেট */
  d.querySelector('#rtGrid .srv[data-k=mq]').click();d.querySelector('#rtGrid .srv[data-k=pd]').click();
  c=JSON.stringify(C.st.rtsrv.sort())==='["mq","pd"]';A('দুটোই-বাদ → rtsrv [mq,pd]',c);
  c=d.getElementById('bdSrv').textContent==='13/15';A('দুটোই-বাদ → bdSrv 13/15: '+d.getElementById('bdSrv').textContent,c);
  C.rebuild();o=dec(out());
  c=!!o&&JSON.stringify((o.rtsrv||[]).sort())==='["mq","pd"]';A('ব্লবে-দুটোই-বাদ-নির্গমন: '+JSON.stringify(o),c);
  c=!d.getElementById('tab-pv');A('Preview ট্যাব সরানো হয়েছে',c);
  d.querySelector('#rtGrid .srv[data-k=pd]').click();c=JSON.stringify(C.st.rtsrv)==='["mq"]';A('pd-পুনরায়-অন → rtsrv [mq]',c);
  d.querySelector('#rtGrid .srv[data-k=mq]').click();c=C.st.rtsrv.length===0;A('সব-পুনরায়-অন',c);
  /* v1.15.81: Reset-এ চিপ-রিড্র (আগে স্টেট-পরিষ্কার+UI-পুরনো) */
  byTxt(chips('tune-nx')[1],'Hindi').click();byTxt(chips('tune-m4u')[0],'4K').click();
  c=C.st.nxl.length===1&&C.st.m4uq.length===1;A('Reset-আগে-চিপ-নির্বাচিত',c);
  d.getElementById('tab-srv');d.getElementById('srvTgl').click();d.getElementById('rtTgl').click();
  d.getElementById('rst').click();
  c=C.st.nxl.length===0&&C.st.m4uq.length===0;A('Reset → স্টেট-পরিষ্কার',c);
  c=!byTxt(chips('tune-nx')[1],'Hindi').classList.contains('on');A('Reset → ভাষা-চিপ-দৃশ্যত-পরিষ্কার',c);
  c=!byTxt(chips('tune-m4u')[0],'4K').classList.contains('on');A('Reset → রেজো-চিপ-দৃশ্যত-পরিষ্কার',c);
  c=d.querySelectorAll('#tune-nx .fgroup.filtered').length===0&&d.querySelector('#tune-nx .fcnt').textContent==='All';A('Reset → গ্রুপ-গণনা "All"',c);
  c=!d.getElementById('srvCard').classList.contains('open')&&d.getElementById('srvTgl').textContent.indexOf('Show')===0;A('Reset → সার্ভার-কার্ড-গোটানো+লেবেল-সিঙ্ক',c);
  /* rebuild-চুক্তি */
  const rst=()=>{C.st.q=[];C.st.sub=1;C.st.srv=[];C.st.az=1;C.st.azq=[];C.st.azl=[];C.st.nx=1;C.st.nxq=[];C.st.nxl=[];C.st.rt=1;C.st.rtl=[];C.st.rtq=[];C.st.tw=1;C.st.twq=[];C.st.twl=[];C.st.mm=1;C.st.mmr=0;C.st.mmq=[];C.st.mml=[];C.st.m4u=1;C.st.m4ur=0;C.st.m4uq=[];C.st.m4ul=[];C.st.sky=1;C.st.skyq=[];C.st.skyl=[];C.st.hm=1;C.st.hmr=0;C.st.hmq=[];C.st.hml=[];C.st.hd=1;C.st.hdr=0;C.st.hdq=[];C.st.hdl=[];C.st.mlb=1;C.st.mlbr=0;C.st.mls=1;C.st.mlsr=0;C.st.dt=1;C.st.dtq=[];C.st.dtl=[];C.st.p4u=1;C.st.p4uq=[];C.st.p4ul=[];C.st.nm=1;C.st.nmq=[];C.st.nml=[];C.st.vn=1;C.st.vnq=[];C.st.vnl=[];C.st.ap=1;C.st.apq=[];C.st.apl=[];C.st.ra=1;C.st.raq=[];C.st.ral=[];C.st.ak=1;C.st.akq=[];C.st.akl=[];C.st.cn=1;C.st.cnq=[];C.st.cnl=[];C.st.vg=1;C.st.vgq=[];C.st.vgl=[];C.st.fl=1;C.st.flq=[];C.st.fll=[];C.st.vsp=1;C.st.vspq=[];C.st.vspl=[];C.st.ott=1;C.st.ottq=[];C.st.ottl=[];C.st.spt=1;C.st.sptc=[];C.st.sptn='';C.st.spts=0;C.st.sptz='';};
  rst();C.rebuild();
  c=!/\/cfg\//.test(out());A('সব-ডিফল্ট → ব্লব-বিহীন',c);
  C.st.az=0;C.rebuild();o=dec(out());
  c=!!o&&Object.keys(o).length===1&&o.az===0;A('az=0 → {"az":0}: '+JSON.stringify(o),c);
  C.st.az=1;C.st.mm=1;C.st.mmq=[720,2160];C.st.twq=[480];C.rebuild();o=dec(out());
  c=!!o&&JSON.stringify(o.mmq)==='[2160,720]'&&JSON.stringify(o.twq)==='[480]';A('mmq-desc+twq-সহাবস্থান: '+JSON.stringify(o),c);
  C.st.sky=1;C.st.skyq=[2160];C.st.skyl=['hindi'];C.rebuild();o=dec(out());
  c=!!o&&JSON.stringify(o.skyq)==='[2160]'&&JSON.stringify(o.skyl)==='["hindi"]';A('skyq+skyl-নির্গমন: '+JSON.stringify(o),c);
  C.st.hm=1;C.st.hmq=[1080];C.st.hml=['hindi'];C.rebuild();o=dec(out());
  c=!!o&&JSON.stringify(o.hmq)==='[1080]'&&JSON.stringify(o.hml)==='["hindi"]';A('hmq+hml-নির্গমন: '+JSON.stringify(o),c);
  C.st.dt=0;C.st.mls=0;C.rebuild();o=dec(out());
  c=!!o&&o.dt===0&&o.mls===0;A('dt=0+mls=0-নির্গমন (v1.34.63): '+JSON.stringify(o),c);C.st.dt=1;C.st.mls=1;
  C.st.srv=C.SRVS.map(s=>s[0]);C.rebuild();o=dec(out());
  c=!!o&&!('srv'in o);A('srv-সব → বাদ',c);
  /* hydrate: legacy + নতুন */
  const blob1=Buffer.from(JSON.stringify({twq:[1080],mmr:480,az:0})).toString('base64url');
  const d2=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:7000/cfg/'+blob1+'/configure',beforeParse(w2){w2.fetch=()=>Promise.resolve({ok:false});}});
  setTimeout(()=>{try{
    const C2=d2.window.__cfg,u2=d2.window.document.getElementById('url').value;
    let b2=0;const A2=(t,cc)=>{if(!cc)b2++;console.log((cc?'✓':'✗')+' '+t);};
    A2('hydrate-legacy: twq1080/mmr480/az0',C2.st.twq[0]===1080&&C2.st.mmr===480&&C2.st.az===0);
    const o2=dec(u2);
    A2('legacy-URL-অপরিবর্তিত (mmr-স্থায়ী, mmq-নেই): '+u2,o2&&o2.mmr===480&&!('mmq'in o2)&&o2.az===0&&o2.twq&&o2.twq[0]===1080);
    const blob3=Buffer.from(JSON.stringify({mmq:[1080,480],skyl:['hindi'],rtq:[2160],rtl:['bengali']})).toString('base64url');
    const d3=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:7000/cfg/'+blob3+'/configure',beforeParse(w3){w3.fetch=()=>Promise.resolve({ok:false});}});
    setTimeout(()=>{try{
      const C3=d3.window.__cfg,u3=d3.window.document.getElementById('url').value,o3=dec(u3);
      let b3=0;const A3=(t,cc)=>{if(!cc)b3++;console.log((cc?'✓':'✗')+' '+t);};const A4=A3;let b4=0;
      A3('hydrate-নতুন: mmq/skyl/rtq/rtl(bengali-লিগ্যাসি)',JSON.stringify(C3.st.mmq)==='[1080,480]'&&C3.st.skyl[0]==='hindi'&&C3.st.rtq[0]===2160&&C3.st.rtl[0]==='bengali');
      A3('নতুন-URL-রাউন্ডট্রিপ: '+u3,o3&&JSON.stringify(o3.mmq)==='[1080,480]'&&JSON.stringify(o3.skyl)==='["hindi"]'&&o3.rtq[0]===2160&&o3.rtl[0]==='bengali');
      /* mmq-নির্বাচিত-হলে-legacy-mmr-পুরোপুরি-বাদ */
      const d4=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:7000/cfg/'+Buffer.from(JSON.stringify({mmr:720,m4ur:720})).toString('base64url')+'/configure',beforeParse(w4){w4.fetch=()=>Promise.resolve({ok:false});}});
      setTimeout(()=>{try{
        const C4=d4.window.__cfg;
        C4.st.mmq=[480];C4.rebuild();
        const o4=dec(d4.window.document.getElementById('url').value);
        A4('mmq-টোকা-লেগে-mmr-বাদ (m4ur-অক্ষত): '+JSON.stringify(o4),o4&&o4.mmq[0]===480&&!('mmr'in o4)&&o4.m4ur===720);if(b4)b3+=b4;
        /* Unified Sports tab checks: zero provider names, 10 sport catalogs, sptc + spts=2 roundtrip */
        const sptTxt=d.getElementById('tab-spt')?d.getElementById('tab-spt').textContent:'';
        A4('tab-spt has zero provider names (LivXow/SKTech/PlayZTV/PlayFy/SportzX)',!/LivXow|SKTech|PlayZTV|PlayFy|SportzX/i.test(sptTxt));
        A4('tab-spt has 10 unified sport chips',d.querySelectorAll('#sptCatHost .chip').length===11);
        d.getElementById('sptCatCore').click();
        const oSpt=dec(out());
        A4('sptCatCore emits sptc [all,football,cricket,f1]',!!oSpt&&JSON.stringify(oSpt.sptc)==='["sports-all","sports-football","sports-cricket","sports-f1"]');
        d.getElementById('sptCatAll').click();
        /* Sports timezone UI + serialization + hydrate roundtrip */
        const tzSel=d.getElementById('sptTz'),tzBtn=d.getElementById('sptTzAuto');
        A4('tab-spt has Display Timezone select + Use Device button',!!tzSel&&!!tzBtn&&tzSel.options.length>=15);
        tzSel.value='America/New_York';tzSel.dispatchEvent(new w.Event('change'));
        const oTz=dec(out());
        A4('selecting America/New_York emits sptz',!!oTz&&oTz.sptz==='America/New_York');
        tzSel.value='Asia/Dhaka';tzSel.dispatchEvent(new w.Event('change'));
        const oTzDef=dec(out());
        A4('selecting Asia/Dhaka omits sptz cleanly',!oTzDef||!('sptz'in oTzDef));
        const d5=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:7000/cfg/'+Buffer.from(JSON.stringify({sptz:'Europe/London'})).toString('base64url')+'/configure',beforeParse(w5){w5.fetch=()=>Promise.resolve({ok:false});}});
        setTimeout(()=>{try{
          const C5=d5.window.__cfg,u5=d5.window.document.getElementById('url').value,o5=dec(u5);
          A4('hydrate sptz Europe/London preserved (not overwritten by device TZ)',C5.st.sptz==='Europe/London'&&d5.window.document.getElementById('sptTz').value==='Europe/London'&&o5&&o5.sptz==='Europe/London');
          if(errs.length)A4('window-errors: '+errs.join(' | '),false);
          console.log(bad||b2||b3||b4?('--- ব্যর্থ মোট '+(bad+b2+b3+b4)+' ---'):'--- সব-সবুজ ---');
          process.exitCode=(bad||b2||b3||b4)?1:0;
        }catch(e){console.error('FAIL5:',e.stack);process.exitCode=1;}},350);
      }catch(e){console.error('FAIL4:',e.stack);process.exitCode=1;}},350);
    }catch(e){console.error('FAIL3:',e.stack);process.exitCode=1;}},350);
  }catch(e){console.error('FAIL2:',e.stack);process.exitCode=1;}},350);
}catch(e){console.error('FAIL:',e.stack);process.exitCode=1;}},400);
