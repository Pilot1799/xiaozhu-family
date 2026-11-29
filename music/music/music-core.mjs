export const SOURCES = ['wy','tx','kw','kg','mg'];
export const QUALITIES = ['320k','192k','128k'];
const text = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[\s·.,，。]/g,'');
const coverHosts = /(?:^|\.)(?:music\.126\.net|gtimg\.cn|qpic\.cn|kuwo\.cn|kugou\.com|kgimg\.com|migu\.cn)$/i;

export function coverUrl(value) {
 if (typeof value !== 'string' || !value.trim()) return '';
 try {
  const raw = value.trim().replace(/\{size\}/gi, '400');
  const url = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
  if (url.username || url.password) return '';
  // Kuwo's older playlist URLs use a hostname outside the CDN certificate.
  const kuwo = /^img([1-4])\.kwcdn\.kuwo\.cn$/i.exec(url.hostname);
  if (kuwo && ['http:', 'https:'].includes(url.protocol)) url.hostname = 'img' + kuwo[1] + '.kuwo.cn';
  if (url.protocol === 'http:' && (coverHosts.test(url.hostname) || url.hostname === 'qpic.y.qq.com')) url.protocol = 'https:';
  return url.protocol === 'https:' ? url.href : '';
 } catch {
  return '';
 }
}

function songCover(song, meta) {
 for (const value of [song.img, meta.picUrl, song.picUrl, meta.img, song.album?.picUrl, song.al?.picUrl, meta.album?.picUrl, song.coverUrl]) {
  const url = coverUrl(value);
  if (url) return url;
 }
 return '';
}

export function normalizeSong(song, fallback='wy') {
 const m=song.meta||{}, source=song.source||m.source||fallback;
 const raw=song.songmid||m.songmid||m.songId||song.songId||song.id||'';
 const songmid=String(raw).replace(new RegExp('^'+source+'[_-]'),'');
 return {...m,...song,meta:{...m,...(source==='tx'&&song.id&&!String(song.id).startsWith('tx_')?{id:m.id||song.id}:{}),songId:songmid},source,songmid,id:source+'_'+songmid,name:song.name||m.name||'未命名歌曲',singer:typeof song.singer==='string'?song.singer:m.singer||'',img:songCover(song,m),albumName:song.albumName||m.albumName||''};
}
export function songKey(song) {
 const artists=String(song.singer||'').split(/、|\s*&\s*|\s*\/\s*/).map(text).sort().join('&');
 return text(song.name)+'@'+artists;
}
export function mergeSongs(rows) {
 const groups=new Map();
 for(const value of rows) for(const row of value.candidates||[value]) {
  const song=normalizeSong(row),key=songKey(song)+(song.singer?'':'@'+song.id);
  if(!song.songmid)continue;
  const found=groups.get(key);
  if(!found)groups.set(key,{...song,candidates:[song]});
  else if(!found.candidates.some(s=>s.source===song.source&&s.songmid===song.songmid))found.candidates.push(song);
 }
 return [...groups.values()].map(group=>{
  group.candidates.sort((a,b)=>SOURCES.indexOf(a.source)-SOURCES.indexOf(b.source));
  const best=group.candidates[0];return {...best,img:best.img||group.candidates.find(s=>s.img)?.img,candidates:group.candidates};
 });
}
export function mergePlaylists(rows) {
 const found=new Map();
 for(const row of rows){const key=text(row.name)+'@'+(row.author?text(row.author):row.source+':'+row.id);if(!found.has(key))found.set(key,row);}
 return [...found.values()];
}
export function plainSong(song) { const {candidates,...clean}=normalizeSong(song);return {...clean,meta:{...song.meta,songId:clean.songmid,albumName:clean.albumName,picUrl:clean.img,qualitys:song.meta?.qualitys||song.qualitys||song.types,_qualitys:song.meta?._qualitys||song._qualitys||song._types,hash:song.meta?.hash||song.hash,strMediaMid:song.meta?.strMediaMid||song.strMediaMid||song.mediaMid,copyrightId:song.meta?.copyrightId||song.copyrightId}}; }
