"""Refresh bounded public catalog metadata and poster files, never video/audio."""
import concurrent.futures,urllib.request,urllib.parse,json,hashlib,time,os,tempfile
from pathlib import Path
ROOT=Path(os.environ.get('MEDIA_STATE','/var/lib/moontvplus'))
BOARDS=[('movie-hot','movie','热门','recommend'),('tv-hot','tv','热门','recommend'),('show','tv','综艺','recommend'),('anime','tv','日本动画','recommend'),('movie-rated','movie','豆瓣高分','rank'),('tv-rated','tv','热门','rank'),('movie-new','movie','最新','time'),('movie-classic','movie','经典','recommend'),('movie-cn','movie','华语','recommend'),('tv-cn','tv','国产剧','recommend')]
def get(url,limit):
 request=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0','Referer':'https://movie.douban.com/'})
 with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request,timeout=10) as response:
  body=response.read(limit+1)
  if len(body)>limit:raise ValueError('size_limit')
  return body

def atomic(file,data):
 file.parent.mkdir(exist_ok=True,parents=True);tmp=file.with_suffix('.tmp');tmp.write_text(json.dumps(data,ensure_ascii=False));os.replace(tmp,file)
def cover(row):
 url=row.get('cover','');host=urllib.parse.urlsplit(url).hostname or ''
 if not url.startswith('https://') or not host.endswith('.doubanio.com'):return row
 key=hashlib.sha256(url.encode()).hexdigest();file=ROOT/'covers'/(key+'.jpg');file.parent.mkdir(exist_ok=True)
 try:
  if not file.exists() or time.time()-file.stat().st_mtime>7*86400:
   body=get(url,300000)
   if not body.startswith(bytes.fromhex('ffd8ff')):return row
   with tempfile.NamedTemporaryFile(dir=file.parent,delete=False) as tmp:tmp.write(body)
   os.chmod(tmp.name,0o644);os.replace(tmp.name,file)
  return {**row,'cover':'/api/home-cover?id='+key}
 except Exception:return row

def board(spec):
 key,kind,tag,sort=spec
 try:
  url='https://movie.douban.com/j/search_subjects?'+urllib.parse.urlencode({'type':kind,'tag':tag,'sort':sort,'page_limit':30,'page_start':0})
  data=json.loads(get(url,300000));items=[{'id':str(r['id']),'title':r['title'],'cover':r.get('cover',''),'rate':str(r.get('rate',''))} for r in data['subjects']]
  if not items:raise ValueError('empty_catalog')
  items=list(concurrent.futures.ThreadPoolExecutor(2).map(cover,items));atomic(ROOT/'catalog'/(key+'-1.json'),{'items':items,'hasMore':len(items)==30,'updatedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())})
  return {'board':key,'items':len(items),'ratings':sum(bool(r['rate']) for r in items)}
 except Exception as e:return {'board':key,'error':type(e).__name__}
def trim_originals():
 folder=ROOT/'covers'
 if not folder.is_dir():return
 now=time.time()
 files=sorted((f for f in folder.iterdir() if f.suffix in ('.jpg','.url')),key=lambda f:f.stat().st_mtime,reverse=True)
 used=0
 for file in files:
  stat=file.stat()
  if now-stat.st_mtime>30*86400 or used+stat.st_size>128*1024*1024:
   file.unlink(missing_ok=True)
  else:
   used+=stat.st_size

def main():
 results=list(concurrent.futures.ThreadPoolExecutor(2).map(board,BOARDS));atomic(ROOT/'catalog-refresh-status.json',{'checkedAt':int(time.time()),'results':results});print(json.dumps(results,ensure_ascii=False),flush=True)
 from publish_home import publish_home
 publish_home(ROOT, BOARDS)
 trim_originals()
if __name__=='__main__':main()
