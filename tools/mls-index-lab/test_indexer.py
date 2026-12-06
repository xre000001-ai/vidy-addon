import unittest,sqlite3,json
from unittest.mock import patch,Mock
import indexer as m
class Test(unittest.TestCase):
 def test_failed_mirror_does_not_starve_untried(self):
  rows=[json.dumps([{'id':'failed'},{'id':'fresh'},{'id':'fresh'},{'id':'ok'},{'id':'old'},{'id':'Joy','url':'https://joya9links.com/view/Joy'}])]
  now=200000
  chosen=m.select_mirror_ids(rows,{'ok':now-1,'old':now-90000},{'failed':now-10,'old':now-80000},now,10)
  self.assertEqual(chosen,['fresh','joya9links.com/Joy','old'])
  chosen=m.select_mirror_ids(rows,{'ok':now-1},{'failed':now-4000},now,10)
  self.assertEqual(chosen,['fresh','old','joya9links.com/Joy','failed'])
 def test_unresolved_links_always_precede_periodic_refresh_of_resolved_mirrors(self):
  now=2000000
  rows=[json.dumps([{'id':'resolved_old','quality':1080}])]+[json.dumps([]) for _ in range(520)]+[json.dumps([{'id':'missing_old','quality':1080}])]
  chosen=m.select_mirror_ids(rows,{'resolved_old':now-20*86400},{'resolved_old':now-20*86400,'missing_old':now-5000},now,10)
  self.assertEqual(chosen,['missing_old','resolved_old'])
 def test_quality_episode(self):
  x=m.extract_post('<p>Episode 12</p><a class="Dbtn" href="https://savelinks.me/view/AbC123">Download 1080p</a>');self.assertEqual((x[0]['episode'],x[0]['quality']),(12,1080))
 def test_joya9_and_savelinks_distinct_hosts(self):
  x=m.extract_post('<a href="https://savelinks.me/view/Same12">720p</a><a href="https://joya9links.com/view/Same12">1080p</a>');self.assertEqual(len(x),2);self.assertEqual(x[1]['url'],'https://joya9links.com/view/Same12')
 def test_episode_range_is_not_single_episode(self):
  x=m.extract_post('<p>Download Now Epi-129-134 WEB-DL</p><a href="https://savelinks.me/view/AbC123">Download 1080p</a>');self.assertEqual((x[0]['episode'],x[0]['episode_end']),(129,134))
 def test_no_false_episode_from_file_size(self):
  x=m.extract_post('<p>Size 700MB</p><a href="https://savelinks.me/view/AbC123">Download 720p</a>');self.assertEqual(x[0]['episode'],0)
 def test_legacy_page_refs(self):
  x=m.other_pages('<a href="http://link.bonghd.com/?x_data=ABC%3D:1">Download</a><a href="https://pixeldrain.com/u/b">PD</a><a href="https://evil.example/?a=x">x</a>');self.assertEqual(len(x),2)
 def test_mirrors(self):
  x=m.mirror_links('<a href="https://gdflix.vip/file/a">GD</a><a href="https://pixeldrain.com/u/xyz">PD</a><a href="https://evil.example/">x</a>');self.assertEqual(len(x),2)
 def test_gdx_mirror_is_preserved(self):
  x=m.mirror_links('<a href="https://gdxfiles.com/file/35yt35mrv8ry">GDx</a><a href="https://evil.example/file/aaa">bad</a>');self.assertEqual([v['url'] for v in x],['https://gdxfiles.com/file/35yt35mrv8ry'])
 def test_general_proxy_is_only_used_for_downstream_mirror(self):
  body='<html>'+('x'*1100)+'<a href="https://gdxfiles.com/file/ABC123">GDx</a></html>'
  with patch.object(m,'MIRROR_PROXIES',['http://general.test:8080']), patch.object(m,'PROXIES',[]), patch('indexer.requests.get',side_effect=RuntimeError('direct blocked')), patch('indexer.subprocess.run',return_value=Mock(returncode=0,stdout=body)) as curl:
   links=m.fetchmirror('XYZ123');self.assertEqual(links[0]['url'],'https://gdxfiles.com/file/ABC123')
   args=curl.call_args.args[0];self.assertIn('http://general.test:8080',args);self.assertIn('https://savelinks.me/view/XYZ123',args)
  # Main site proxy selection remains separate from the general mirror pool.
  with patch.object(m,'MIRROR_PROXIES',['http://general.test:8080']),patch.object(m,'PROXIES',[]),patch('indexer.requests.get',return_value=Mock(status_code=200,text='{"code":401}',raise_for_status=lambda:None)),patch('indexer.subprocess.run') as curl:
   with self.assertRaises(ValueError):m.wp(1)
   curl.assert_not_called()
 def test_reader_error(self):
  with patch('indexer.requests.get',return_value=Mock(status_code=200,text='{"code":401}',raise_for_status=lambda:None)):
   with self.assertRaises(ValueError):m.wp(1)
 def test_untitled_wp_post(self):
  db=sqlite3.connect(':memory:');db.execute('CREATE TABLE posts(id INTEGER PRIMARY KEY,title TEXT,url TEXT,date TEXT,modified TEXT,links TEXT)')
  m.savepost(db,{'id':42,'title':{'rendered':''},'link':'https://mlsbd.co/untitled','content':{'rendered':''}})
  self.assertEqual(db.execute('select title from posts').fetchone()[0],'[Untitled WP post 42]')
 def test_empty_response_retains_last_good_refs(self):
  db=sqlite3.connect(':memory:');db.execute('CREATE TABLE posts(id INTEGER PRIMARY KEY,title TEXT,url TEXT,date TEXT,modified TEXT,links TEXT)')
  a={'id':5,'title':{'rendered':'Show'},'link':'https://mlsbd.co/a','content':{'rendered':'<a href="https://savelinks.me/view/ABC">720p</a><a href="https://gdxfiles.com/file/abc">GDx</a>'}}
  m.savepost(db,a);m.savepost(db,dict(a,content={'rendered':''}))
  self.assertEqual(json.loads(db.execute('SELECT links FROM posts').fetchone()[0])[0]['id'],'ABC')
  self.assertEqual(len(json.loads(db.execute('SELECT links FROM post_other').fetchone()[0])),1)
 def test_upsert_invalid_transaction(self):
  db=sqlite3.connect(':memory:');db.execute('CREATE TABLE posts(id INTEGER PRIMARY KEY,title TEXT,url TEXT,date TEXT,modified TEXT,links TEXT)')
  a={'id':1,'title':{'rendered':'Good'},'link':'https://mlsbd.co/a','content':{'rendered':'<a href="https://savelinks.me/view/AAA">720p</a>'}}
  with db:m.savepost(db,a)
  with self.assertRaises(ValueError):
   with db:m.savepost(db,dict(a,link=''))
  self.assertEqual(json.loads(db.execute('SELECT links FROM posts').fetchone()[0])[0]['id'],'AAA')
 def test_hubcloud_and_watch_online_q0_preserved(self):
  import export_index
  links=m.mirror_links('<a href="https://hubcloud.one/video/abc_123">Hub</a><a href="https://evil.example/video/abc">No</a>')
  self.assertEqual([x['url'] for x in links],['https://hubcloud.one/video/abc_123'])
  sav=[{'id':'hd','q':1080,'ep':1,'ep_end':1},{'id':'low','q':480,'ep':1,'ep_end':1},{'id':'watch','q':0,'ep':1,'ep_end':1}]
  self.assertEqual([x['id'] for x in export_index.filter_quality_sav(sav)],['hd','watch'])
  chosen=m.select_mirror_ids([json.dumps([{'id':'hd','quality':1080},{'id':'low','quality':480},{'id':'watch','quality':0}])],{},{},100000,10)
  self.assertEqual(chosen,['hd','watch'])
 def test_recent_unresolved_post_retries_before_ancient_dead_links(self):
  now=500000
  rows=[json.dumps([{'id':'recent2026','quality':1080}])]+[json.dumps([]) for _ in range(520)]+[json.dumps([{'id':'dead2022','quality':1080}])]
  attempts={'dead2022':now-90000,'recent2026':now-4000}
  chosen=m.select_mirror_ids(rows,{},attempts,now,10)
  self.assertEqual(chosen,['recent2026','dead2022'])
 def test_wp_direct_fallback_before_reader(self):
  payload=json.dumps([{'id':99,'content':{'rendered':'ok'}}])
  calls=[]
  def fake_get(url,**kw):
   calls.append(url)
   return Mock(status_code=200,text=payload,raise_for_status=lambda:None)
  with patch.object(m,'PROXIES',['http://dead.proxy:8080']),patch('indexer.subprocess.run',return_value=Mock(returncode=28,stdout='')),patch('indexer.requests.get',side_effect=fake_get):
   res=m.wp(1)
   self.assertEqual(res[0]['id'],99)
   self.assertEqual(len(calls),1)
   self.assertTrue(calls[0].startswith('https://mlsbd.co/wp-json/'))
if __name__=='__main__':unittest.main()
