import {Invalid} from './store.mjs';

const day=86400000;
const kinds=['music','video'];
const keyOf=value=>typeof value==='string'?value.normalize('NFKC').trim().toLowerCase().slice(0,180):'';

export async function playbackQuality(store) {
  await store.db.exec(`CREATE TABLE IF NOT EXISTS playback_attempts (
    token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, content_key TEXT NOT NULL,
    at INTEGER NOT NULL, outcome TEXT NOT NULL, wait_ms INTEGER);
    CREATE INDEX IF NOT EXISTS playback_sample_age ON playback_attempts(at);
    CREATE INDEX IF NOT EXISTS playback_sample_content ON playback_attempts(kind,content_key,at);`);
  let nextClean=0;
  async function trim(now){
    if(now<nextClean)return;
    nextClean=now+60000;
    try{
      await store.run('DELETE FROM playback_attempts WHERE at<?',now-7*day);
      await store.run('DELETE FROM playback_attempts WHERE token IN (SELECT token FROM playback_attempts ORDER BY at DESC,token LIMIT 32000 OFFSET 30000)');
    }catch(e){nextClean=0;throw e;}
  }
  return {
    async event(user,d){
      if(!kinds.includes(d.kind)||!['start','playing','failed','superseded'].includes(d.event)||!/^[-a-f0-9]{36}$/i.test(d.token||'')||!Number.isFinite(d.ms))throw new Invalid('播放状态无效');
      const now=store.clock(),ms=Math.round(Math.max(0,Math.min(600000,d.ms)));
      await trim(now);
      await store.run(`INSERT INTO playback_attempts(token,user_id,kind,content_key,at,outcome,wait_ms) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(token) DO UPDATE SET outcome=excluded.outcome,wait_ms=excluded.wait_ms
        WHERE playback_attempts.user_id=excluded.user_id AND playback_attempts.kind=excluded.kind
        AND playback_attempts.outcome='start' AND excluded.outcome<>'start'`,d.token,user,d.kind,keyOf(d.key),now-ms,d.event,d.event==='playing'?ms:null);
      return {ok:true};
    },
    async summary(){
      const now=store.clock();
      const rows=await store.all('SELECT kind,outcome,wait_ms,at FROM playback_attempts WHERE at>=?',now-day);
      return kinds.map(kind=>{
        const samples=rows.filter(r=>r.kind===kind);
        const times=samples.filter(r=>r.outcome==='playing').map(r=>r.wait_ms).sort((a,b)=>a-b);
        const waiting=samples.filter(r=>r.outcome==='start' && r.at>=now-120000).length;
        const unreported=samples.filter(r=>r.outcome==='start' && r.at<now-120000).length;
        const failed=samples.filter(r=>r.outcome==='failed').length;
        const superseded=samples.filter(r=>r.outcome==='superseded').length;
        return {kind,attempts:samples.length-waiting,played:times.length,failed,superseded,unreported,waiting,p90:times.length?times[Math.ceil(times.length*.9)-1]:null};
      });
    },
    async proven(d){
      if(!kinds.includes(d.kind)||!Array.isArray(d.keys)||d.keys.length>180)throw new Invalid('推荐内容无效');
      const keys=[...new Set(d.keys.map(keyOf).filter(Boolean))];
      if(!keys.length)return [];
      const rows=await store.all(`SELECT content_key FROM playback_attempts WHERE kind=? AND at>=? AND outcome<>'superseded' AND content_key IN (${keys.map(()=>'?').join(',')})
        GROUP BY content_key HAVING SUM(CASE WHEN outcome='playing' THEN 1 ELSE 0 END)>0
        AND SUM(CASE WHEN outcome='playing' THEN 1 ELSE 0 END)*2>=COUNT(*)`,d.kind,store.clock()-day,...keys);
      return rows.map(r=>r.content_key);
    }
  };
}
