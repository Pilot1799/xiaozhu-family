export type Channel = { id:string; tvgId:string; name:string; group:string; logo:string; url:string };
export function channelName(name:string):string {
 const uhd=/^CCTV[ -]*([48])K\b/i.exec(name); if(uhd)return `CCTV-${uhd[1]}K`;
 const clean=name.normalize('NFKC').replace(/\s*\((?:\d{3,4}p|HD|SD|FHD|UHD)\)\s*/gi,'').replace(/(?:高清|超清|标清|蓝光|超高清)|\b(?:FHD|UHD|HD|SD|4K|8K)\b/gi,'').trim();
 const cctv=/^CCTV[\s-]*(\d{1,2})(\+)?(?:\s|综合|财经|综艺|中文国际|体育|电影|军事|电视剧|纪录|科教|戏曲|社会与法|新闻|少儿|音乐|奥林匹克|农业农村|$)/i.exec(clean);
 const labels: Record<string,string> = {'1':'综合','2':'财经','3':'综艺','4':'中文国际','5':'体育','5+':'体育赛事','6':'电影','7':'国防军事','8':'电视剧','9':'纪录','10':'科教','11':'戏曲','12':'社会与法','13':'新闻','14':'少儿','15':'音乐','16':'奥林匹克','17':'农业农村'};
 const number = cctv ? Number(cctv[1])+(cctv[2]||'') : '';
 return cctv ? 'CCTV-'+number+' '+(labels[number]||'') : clean;
}
export function normalizeChannels<T extends Channel>(input:T[]):T[]{
 const seen=new Set<string>();const identities=new Map<string,{name:string;group:string;logo:string}>();const output:T[]=[];
 for(const channel of input){
  let url:URL;try{url=new URL(channel.url);}catch{continue;}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)continue;
  url.hash=''; // Do not strip query tokens or collapse different signed endpoints.
  const name=channelName(channel.name);const cctv=/^CCTV-\d+\+?(?:\s|$)/.test(name);
  const key=cctv?name:channel.tvgId.trim().toLowerCase()||channel.group.trim().toLowerCase()+'::'+name.toLowerCase();
  const identity=identities.get(key)||{name,group:channel.group||'其他频道',logo:channel.logo};
  identities.set(key,identity);
  const duplicate=key+'\0'+url.href;if(seen.has(duplicate))continue;seen.add(duplicate);
  output.push({...channel,...identity,url:url.href});
 }
 return output;
}
