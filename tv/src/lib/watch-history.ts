import type { PlayRecord } from './db.client';

export function titleKey(title: string) {
  return String(title || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
}

export function workKey(record: PlayRecord) {
  return JSON.stringify([titleKey(record.title), (record.year || '').trim(),
    record.is_duanju ? 'short' : record.total_episodes > 1 ? 'series' : 'movie', record.origin || 'vod']);
}

export function recentWorks(records: Record<string,PlayRecord>, limit = 10) {
  const groups = new Map<string,PlayRecord & {key:string; sourceKeys:string[]}>();
  const rows = Object.entries(records).sort(([a,x],[b,y])=>y.save_time-x.save_time || a.localeCompare(b));
  for (const [key,record] of rows) {
    const identity = workKey(record);
    const item = groups.get(identity);
    if (item) item.sourceKeys.push(key);
    else if (groups.size < limit) groups.set(identity,{...record,key,sourceKeys:[key]});
  }
  return Array.from(groups.values());
}

export function watchCaption(record: PlayRecord) {
  const seconds=Math.max(0,Math.floor(record.play_time));
  const time=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  return (record.total_episodes>1 ? (record.episode_label || '第 '+record.index+' 集') : '继续播放')+' · '+time;
}
