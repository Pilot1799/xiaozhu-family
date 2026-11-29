"""Bounded short-drama metadata snapshot. No manifests, keys or video bytes."""
import concurrent.futures, datetime, hashlib, json, os, re, unicodedata, urllib.parse, urllib.request
from film_source_refresh import snapshot
from pathlib import Path

ROOT=Path(os.environ.get('MEDIA_STATE','/var/lib/moontvplus'))
SOURCE_PRIORITY={'custom_426223a1f6':0,'guangsu':1,'ffzy':2,'lzi':3,'baofeng':4}
GROUPS=[('romance','言情甜宠','言情|女恋|女频|恋爱|闪婚'),('rebirth','重生逆转','重生|民国'),('travel','穿越年代','穿越|年代'),('fantasy','古装仙侠','古装|仙侠'),('counter','逆袭爽剧','反转|逆袭|成长'),('city','现代都市','都市'),('mystery','悬疑脑洞','悬疑|脑洞'),('anime','漫剧','漫剧')]
def get(api,**query):
 url=api.rstrip('/')+'?'+urllib.parse.urlencode(query)
 request=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0','Accept':'application/json'})
 with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request,timeout=9) as r:
  b=r.read(2200001)
  if len(b)>2200000:raise ValueError('metadata_size_limit')
  return json.loads(b.decode('utf-8-sig'))
def text(value,limit=160):return re.sub('<[^>]*>','',str(value or '')).strip()[:limit]
def category(name):return [key for key,_,pattern in GROUPS if re.search(pattern,name)]
def timestamp(value):
 try:return int(datetime.datetime.strptime(str(value),'%Y-%m-%d %H:%M:%S').replace(tzinfo=datetime.timezone(datetime.timedelta(hours=8))).timestamp())
 except (ValueError,TypeError):return 0
def make_item(row,source,labels):
 if re.search('擦边|倫理|伦理|成人',str(row.get('type_name',''))):return None
 links=[u for u in re.findall(r'https?://[^#$\s]+',str(row.get('vod_play_url',''))) if re.search(r'\.(m3u8|mp4)(?:\?|$)',u,re.I)]
 if not links:return None
 title=text(row.get('vod_name'));year=text(row.get('vod_year'),4)
 if not title:return None
 stable=re.sub(r'\s+','',unicodedata.normalize('NFKC',title)).casefold()+'|'+year
 tags=set(labels+category(str(row.get('type_name',''))+' '+str(row.get('vod_class',''))))
 if '漫剧' in title:tags.add('anime')
 cover=text(row.get('vod_pic'),1500)
 if not cover.startswith('https://'):cover=''
 return {'key':hashlib.sha256(stable.encode()).hexdigest()[:20],'title':title,'cover':cover,'year':year,'remarks':text(row.get('vod_remarks'),50),'updated':timestamp(row.get('vod_time')),'categories':sorted(tags),'source':source['key'],'id':str(row.get('vod_id')),'priority':SOURCE_PRIORITY[source['key']]}
def main():
 ROOT.mkdir(parents=True,exist_ok=True);file=ROOT/'short-drama-cache.json'
 try:old=json.loads(file.read_text())
 except Exception:old={}
 sources=[s for s in snapshot()['sources'] if not s.get('disabled') and s.get('key') in SOURCE_PRIORITY]
 jobs=[];errors=[]
 def classes(s):
  try:
   data=get(s['api'],ac='list');cs=data.get('class',[])
   parents=[x for x in cs if re.search('短剧|短劇',str(x.get('type_name',''))) and not re.search('擦边|伦理',str(x.get('type_name','')))]
   ids={str(x['type_id']) for x in parents}
   relevant=parents+[x for x in cs if str(x.get('type_pid')) in ids and x not in parents and category(str(x.get('type_name',''))) and not re.search('擦边|伦理',str(x.get('type_name','')))]
   return [(s,str(x['type_id']),category(str(x.get('type_name','')))) for x in relevant[:12]]
  except Exception as e:errors.append({'source':s['key'],'stage':'categories','error':type(e).__name__});return []
 with concurrent.futures.ThreadPoolExecutor(3) as pool:
  for batch in pool.map(classes,sources):jobs.extend(batch)
 # Fixed source/category set; at most 48 small pages per refresh.
 buckets={};allowed={s['key'] for s in sources}
 for k,v in old.get('buckets',{}).items():
  if k.split(':')[0] in allowed:buckets[k]=v
 def page(job):
  s,tid,labels=job;key=s['key']+':'+tid
  try:
   data=get(s['api'],ac='detail',t=tid,pg=1);items=[make_item(r,s,labels) for r in data.get('list',[])[:60]]
   return key,[r for r in items if r]
  except Exception as e:errors.append({'source':s['key'],'stage':tid,'error':type(e).__name__});return key,None
 with concurrent.futures.ThreadPoolExecutor(3) as pool:
  for key,items in pool.map(page,jobs[:48]):
   if items:buckets[key]=items
 buckets=dict(list(buckets.items())[:48]);merged={}
 for batch in buckets.values():
  for item in batch:
   k=item['key'];existing=merged.get(k)
   if existing:
    tags=sorted(set(existing['categories']+item['categories']));updated=max(existing['updated'],item['updated'])
    if item['priority']<existing['priority']:merged[k]=dict(item)
    merged[k].update(categories=tags,updated=updated)
   else:merged[k]=dict(item)
 items=sorted(merged.values(),key=lambda x:(-x['updated'],x['key']))[:1200]
 if not items:raise RuntimeError('No usable short-drama metadata; retained previous snapshot')
 for item in items:item.pop('priority',None)
 result={'updatedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'items':items,'buckets':buckets,'sourceCount':len({i['source'] for i in items}),'errors':errors}
 encoded=json.dumps(result,ensure_ascii=False)
 if len(encoded.encode())>4000000:raise RuntimeError('snapshot_size_limit')
 tmp=file.with_suffix('.tmp');tmp.write_text(encoded);os.replace(tmp,file)
 print(json.dumps({'items':len(items),'sources':result['sourceCount'],'categories':{key:sum(key in i['categories'] for i in items) for key,_,_ in GROUPS},'errors':errors,'bytes':len(encoded.encode())},ensure_ascii=False))
if __name__=='__main__':main()
