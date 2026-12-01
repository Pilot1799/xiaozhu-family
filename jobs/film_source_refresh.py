"""Refresh only the CMS API addresses of the owner's existing film sources."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import base64
import hashlib
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import ssl
import subprocess
import tempfile
import time
import unicodedata
from urllib.parse import urlencode, urljoin, urlsplit

FEEDS = (
    'ljfbin2/tv-sources', 'Crest10086/libretv-sources', 'hthyeah/libretv-sources',
)
# 家庭版：状态目录与影视 SQLite 都在共享数据卷里（环境变量由 jobs/runner.py 注入）。
STATE = Path(os.environ.get('FILM_SOURCES_STATE', '/data/catalog/film-sources'))
IDENTITIES = Path(__file__).with_name('film-source-identities.json')
DB_PATH = Path(os.environ.get('TV_SQLITE', '/data/tv.sqlite'))
LIMIT = 2 * 1024 * 1024


def fetch_json(url, redirects=2):
    """Pin the TLS connection to a public address, preserving SNI and cert verification."""
    u = urlsplit(url)
    if u.scheme != 'https' or u.port not in (None, 443) or not u.hostname or u.username or u.password:
        raise ValueError('not public HTTPS')
    addresses = socket.getaddrinfo(u.hostname, 443, type=socket.SOCK_STREAM)
    ips = list(dict.fromkeys(item[4][0] for item in addresses))
    if not ips or not all(ipaddress.ip_address(ip).is_global for ip in ips):
        raise ValueError('non-public address')
    # Some resolvers return several IPv6 records first on this IPv4-only host.
    ips.sort(key=lambda ip: ipaddress.ip_address(ip).version)
    context = ssl.create_default_context()
    conn = http.client.HTTPSConnection(u.hostname, timeout=7, context=context)
    try:
        for ip in ips[:3]:
            try:
                raw = socket.create_connection((ip,443), timeout=4)
                break
            except OSError:
                if ip == ips[:3][-1]:
                    raise
        with raw:
            conn.sock = context.wrap_socket(raw, server_hostname=u.hostname)
            conn.sock.settimeout(7)
            conn.request('GET', u.path + ('?' + u.query if u.query else ''),
                         headers={'Accept':'application/json','User-Agent':'Xiaozhu-Film-Sources/1'})
            response = conn.getresponse()
            if response.status in (301,302,303,307,308) and redirects:
                target=response.getheader('Location')
                if not target:
                    raise ValueError('empty redirect')
                return fetch_json(urljoin(url,target), redirects-1)
            if response.status != 200:
                raise ValueError('HTTP '+str(response.status))
            data = response.read(LIMIT + 1)
            if len(data) > LIMIT:
                raise ValueError('response too large')
            return json.loads(data.decode('utf-8-sig'))
    finally:
        conn.close()


def endpoint(url):
    if not isinstance(url, str) or len(url)>512:
        return ''
    try:
        u = urlsplit(url.strip())
        if (u.scheme != 'https' or not u.hostname or u.netloc.lower() != u.hostname.lower()
            or u.query or u.fragment or not re.fullmatch(r'(?:/[A-Za-z0-9_-]+)*(?:/[A-Za-z0-9_-]+\.php)?/provide/vod(?:/at/json)?/?',u.path)):
            return ''
        return 'https://'+u.hostname.lower()+u.path.rstrip('/')
    except ValueError:
        return ''


def brand(name):
    name = unicodedata.normalize('NFKC',name).split('(')[0]
    name = re.sub(r'[^\u4e00-\u9fffA-Za-z0-9]','',name)
    return name.removesuffix('资源').lower()


def read_feed(repo):
    try:
        try:
            data=fetch_json('https://raw.githubusercontent.com/'+repo+'/main/sources.json')
        except (OSError,ValueError,http.client.HTTPException):
            # Same repository and branch; the contents API has a different network route.
            obj=fetch_json('https://api.github.com/repos/'+repo+'/contents/sources.json?ref=main')
            if obj.get('encoding')!='base64' or obj.get('type')!='file':
                raise ValueError('invalid GitHub file')
            data=json.loads(base64.b64decode(obj['content']).decode('utf-8-sig'))
        rows=data['sources']
        if not isinstance(rows,list) or not 0<len(rows)<=1000:
            raise ValueError('invalid list')
        result=[]
        for item in rows:
            if not isinstance(item,dict) or item.get('isAdult') not in (None,False):
                continue
            url=endpoint(item.get('url'))
            name=item.get('name')
            if url and isinstance(name,str):
                result.append((brand(name),url))
        if not result:
            raise ValueError('no eligible APIs')
        return repo,result
    except (OSError,ValueError,KeyError,TypeError,http.client.HTTPException):
        return repo,[]


def confirms(url, evidence, fetch=fetch_json):
    # The original IDs stay meaningful for saved episodes, even when a source moves.
    try:
        data=fetch(url+'?'+urlencode({'ac':'detail','ids':','.join(evidence)}))
        verified=set()
        for row in data.get('list',[]):
            key=str(row.get('vod_id',''))
            if key not in evidence:
                continue
            normal=lambda title: ''.join(unicodedata.normalize('NFKC',title).split()).casefold()
            if normal(row['vod_name']) != normal(evidence[key]):
                continue
            if re.search(r'https://[^#$\s]+\.(?:m3u8|mp4)(?:[?#$]|$)',str(row.get('vod_play_url','')),re.I):
                verified.add(key)
        return len(verified)>=2
    except (OSError,ValueError,TypeError,KeyError,AttributeError,http.client.HTTPException):
        return False


def catalog_works(url):
    try:
        data=fetch_json(url+'?ac=list&pg=1')
        return any(isinstance(item,dict) and item.get('vod_id') and item.get('vod_name')
                   for item in data.get('list',[]))
    except (OSError,ValueError,TypeError,KeyError,AttributeError,http.client.HTTPException):
        return False


def decide(row, identity, feeds, verify=confirms, catalog=catalog_works):
    current=endpoint(row['api'])
    if not current:
        return 'unsupported',None
    names={brand(row['name']),brand(identity['name'])}
    options=list(dict.fromkeys(url for label,url in feeds if label in names or url==current))
    if verify(current,identity['identity']):
        if current in options:
            return 'listed_working',None
        return ('kept_working' if options else 'working_unlisted'),None
    if catalog(current):
        return ('kept_working' if options else 'working_unlisted'),None
    official=[endpoint(url) for url in identity.get('official_apis', [])]
    for url in dict.fromkeys([url for url in official if url] + options):
        if url != current and verify(url,identity['identity']):
            return 'updated',url
    if not any(official) and not options:
        return 'unlisted_no_replacement',None
    return 'unverified',None


def query(sql, params=()):
    conn = sqlite3.connect(DB_PATH, timeout=20)
    try:
        conn.create_function('md5', 1, lambda value: hashlib.md5(str(value).encode()).hexdigest())
        cur = conn.execute(sql, params)
        if cur.description is None:
            conn.commit()
            return str(cur.rowcount)
        rows = cur.fetchall()
        conn.commit()
        return rows[0][0] if rows else ''
    finally:
        conn.close()


def snapshot():
    # Only the revision and public source metadata are transferred out of the database.
    return json.loads(query("""SELECT json_object('revision',md5(config),'sources',
      (SELECT json_group_array(json_object('key',s.value->>'key','name',s.value->>'name','api',s.value->>'api','disabled',s.value->>'disabled'))
       FROM json_each(json_extract(config,'$.SourceConfig')) s)) FROM admin_config WHERE id=1"""))


def apply_changes(changes, revision):
    """把已验证的新地址写回 admin_config（SQLite），并同步 ConfigFile 的 api_site 镜像。

    家庭版适配：原 PG 实现用一条带 md5 CAS 的大 SQL 完成同样的事；这里在 Python 里
    改 JSON、再用 md5(config) 做 CAS 更新，语义一致（机主在验证期间改了配置就整轮放弃）。
    新地址写入数据库后，影视服务下次重启时生效（jobs 容器无权重启影视服务）。
    """
    raw = query("SELECT config FROM admin_config WHERE id=1")
    if not raw:
        raise RuntimeError('admin_config missing')
    if hashlib.md5(raw.encode()).hexdigest() != revision:
        raise RuntimeError('configuration changed while checking; retry on next run')
    doc = json.loads(raw)
    for src in doc.get('SourceConfig', []):
        if src.get('key') in changes and not src.get('disabled'):
            src['api'] = changes[src['key']]
    try:
        file = json.loads(doc.get('ConfigFile') or '{}')
    except (TypeError, ValueError):
        file = {}
    api_site = file.get('api_site')
    if isinstance(api_site, dict) and api_site:
        for key, site in api_site.items():
            if key in changes and isinstance(site, dict):
                site['api'] = changes[key]
        doc['ConfigFile'] = json.dumps(file, ensure_ascii=False)
    new_raw = json.dumps(doc, ensure_ascii=False)
    updated = query("UPDATE admin_config SET config=?, updated_at=? WHERE id=1 AND md5(config)=?",
                    (new_raw, int(time.time() * 1000), revision))
    if updated != '1':
        raise RuntimeError('configuration changed while checking; retry on next run')


def write_state(name,data):
    STATE.mkdir(parents=True,exist_ok=True,mode=0o700)
    with tempfile.NamedTemporaryFile(dir=STATE,mode='w',delete=False) as f:
        json.dump(data,f,ensure_ascii=False)
        tmp=f.name
    os.replace(tmp,STATE/name)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--apply',action='store_true')
    args=parser.parse_args()
    identity=json.loads(IDENTITIES.read_bytes())
    db=snapshot()
    sites=[s for s in db['sources'] if s['key'] in identity and not s.get('disabled')]
    with ThreadPoolExecutor(3) as pool:
        upstream=dict(pool.map(read_feed,FEEDS))
        candidates=[pair for pairs in upstream.values() for pair in pairs]
        def check(site):
            return decide(site,identity[site['key']],candidates)
        results=list(pool.map(check,sites))
    changes={s['key']:url for s,(_,url) in zip(sites,results) if url}
    report={'checked':int(time.time()),'subscriptions':{k:len(v) for k,v in upstream.items()},
            'allowed':len(identity),'enabled_in_scope':len(sites),'changes':len(changes),
            'sources':{s['key']:reason for s,(reason,_) in zip(sites,results)}}
    if args.apply:
        if changes:
            apply_changes(changes, db['revision'])
        write_state('status.json',report)
    print(json.dumps(report))
    if not any(upstream.values()):
        raise SystemExit('all subscriptions unavailable; see report for official API checks and changes')


if __name__=='__main__':
    main()
