import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {createStore} from '../store.mjs';
import {playbackQuality} from '../playback-quality.mjs';
test('startup reports are idempotent, scoped to each user and kind, and retained for seven days',async()=>{
  let now=1800000000000;
  const store=await createStore(':memory:',true,()=>now);
  try {
    const quality=await playbackQuality(store);
    async function sample(kind,event,ms=0){
      const token=randomUUID(), d={token,kind,event:'start',ms:0,key:'测试'};
      await quality.event(100,d);
      await quality.event(101,{...d,event:'playing',ms:5});
      if(event!=='start')await quality.event(100,{...d,event,ms});
      await quality.event(100,d);
    }
    for(const time of [100,200,300,1000])await sample('music','playing',time);
    await sample('music','failed',2100);await sample('video','start');
    await sample('music','superseded',400);
    assert.equal((await quality.summary())[1].waiting,1);
    now+=121000;
    assert.deepEqual(await quality.summary(),[
      {kind:'music',attempts:6,played:4,failed:1,superseded:1,unreported:0,waiting:0,p90:1000},
      {kind:'video',attempts:1,played:0,failed:0,superseded:0,unreported:1,waiting:0,p90:null}
    ]);
    assert.deepEqual(await quality.proven({kind:'music',keys:['测试','未知']}),['测试']);
    assert.deepEqual(await quality.proven({kind:'video',keys:['测试']}),[]);
    now+=8*86400000;await sample('video','playing',250);
    assert.equal((await store.get('SELECT COUNT(*) AS n FROM playback_attempts')).n,1);
  } finally {await store.db.close();}
});
