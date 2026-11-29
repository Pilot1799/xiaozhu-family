import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibraryStore } from '../library-store.mjs';
import { createPlaybackQueue } from '../music/queue.mjs';
const track = i => ({
  id: 'wy_' + i,
  source: 'wy',
  songmid: String(i),
  name: '歌曲' + i,
  singer: '歌手'
});
const library = n => ({
  defaultList: [],
  loveList: [],
  userList: [{
    id: 'mine',
    name: '收藏',
    list: Array.from({
      length: n
    }, (_, i) => track(i + 1))
  }]
});
test('indexed library isolates users, returns small directories, and pages one playlist', async () => {
  const db = await createLibraryStore(':memory:');
  try {
    await db.ensure('a', async () => library(251));
    await db.ensure('b', async () => library(2));
    assert.equal((await db.lists('a')).lists[2].total, 251);
    assert.ok(JSON.stringify(await db.lists('a')).length < 1000);
    assert.equal((await db.items('b', 'mine')).list.length, 2);
    assert.equal((await db.items('a', 'mine', 2)).list[0].name, '歌曲101');
    assert.equal((await db.items('a', 'mine', 3)).hasMore, false);
    assert.equal(await db.items('other', 'mine'), null);
  } finally {
    await db.close();
  }
});
test('cold concurrent reads share one upstream fetch and failed refresh preserves data', async () => {
  let now = 100000,
    calls = 0;
  const db = await createLibraryStore(':memory:', {
    clock: () => now,
    ttl: 30
  });
  const load = async () => {
    calls++;
    await new Promise(r => setTimeout(r, 10));
    return library(4);
  };
  try {
    await Promise.all([db.ensure('a', load), db.ensure('a', load)]);
    assert.equal(calls, 1);
    now += 50;
    await assert.rejects(db.force('a', async () => {
      throw Error('upstream down');
    }));
    assert.equal((await db.items('a', 'mine')).total, 4);
    await db.invalidate('a');
    await db.force('a', async () => library(5));
    assert.equal((await db.items('a', 'mine')).total, 5);
  } finally {
    await db.close();
  }
});
test('play-all queue survives browsing changes, selects songs, and advances sequentially', () => {
  const q = createPlaybackQueue(),
    page = [track(1), track(2), track(3)];
  q.replace(page);
  page.splice(0);
  assert.equal(q.snapshot().list.length, 3);
  assert.equal(q.step(1).songmid, '2');
  assert.equal(q.select(2).songmid, '3');
  assert.equal(q.step(1).songmid, '1');
  assert.equal(q.select(99), null);
  q.clear();
  assert.equal(q.step(1), null);
});
test('new playlist and batch additions update the index without rereading every song', async () => {
  const db = await createLibraryStore(':memory:');
  try {
    await db.ensure('a', async () => library(2));
    await db.addList('a', 'new', '新歌单');
    await db.append('a', 'new', [track(7), track(8)]);
    assert.equal((await db.lists('a')).lists.find(x => x.id === 'new').total, 2);
    assert.equal((await db.items('a', 'new')).list[1].name, '歌曲8');
    assert.equal(await db.items('b', 'new'), null);
  } finally {
    await db.close();
  }
});
test('a slow refresh cannot overwrite a playlist written while it was in flight', async () => {
  let now = 100000,
    finish;
  const db = await createLibraryStore(':memory:', {
    clock: () => now,
    ttl: 10
  });
  try {
    await db.ensure('a', async () => library(1));
    now += 20;
    await db.ensure('a', () => new Promise(resolve => finish = resolve));
    await Promise.resolve();
    await db.addList('a', 'new', '刚创建');
    await db.append('a', 'new', [track(8)]);
    finish(library(1));
    await new Promise(r => setTimeout(r, 0));
    assert.equal((await db.items('a', 'new')).total, 1);
  } finally {
    await db.close();
  }
});

test('batch boundaries and concurrent appends preserve every track and its position', async () => {
  const db = await createLibraryStore(':memory:');
  try {
    await db.ensure('member', async () => library(129));
    const block = (start, count) => Array.from({length:count}, (_, i) => track(start + i));
    await Promise.all([db.append('member','mine',block(130,130)),db.append('member','mine',block(260,9))]);
    const all = await db.allItems('member','mine');
    assert.equal(all.length,268);
    assert.equal(new Set(all.map(song=>song.id)).size,268);
    assert.equal(all[128].name,'歌曲129');
    for (const [first, last] of [[130,259],[260,268]]) {
      const start = all.findIndex(song=>song.id==='wy_'+first);
      assert.deepEqual(all.slice(start,start+last-first+1).map(song=>song.id),block(first,last-first+1).map(song=>song.id));
    }
    assert.equal((await db.items('member','mine',2,128)).total,268);
  } finally { await db.close(); }
});

test('deleting a personal list survives an in-flight refresh and preserves another user’s list', async () => {
  const db = await createLibraryStore(':memory:');
  try {
    for (const user of ['a', 'b']) await db.ensure(user, () => library(2));
    let release, began;
    const fetching = new Promise(resolve => { began = resolve; });
    const refreshing = db.force('a', () => new Promise(resolve => {
      release = resolve;
      began();
    }));
    await fetching;
    await db.removeList('a', 'mine');
    release(library(2));
    await refreshing;
    await db.removeList('a', 'mine');
    assert.equal(await db.items('a', 'mine'), null);
    assert.deepEqual(await db.allItems('a', 'mine'), []);
    assert.deepEqual((await db.lists('a')).lists.map(x => x.id), ['default', 'love']);
    assert.equal((await db.items('b', 'mine')).total, 2);
  } finally {
    await db.close();
  }
});

test('removal uses the original typed entry ID and scopes changes to one user and playlist', async()=>{
  const store=await createLibraryStore(':memory:');
  const sample={defaultList:[{...track(7),id:'legacy-a'},{...track(8),id:7},{...track(9),id:'7'}],loveList:[{...track(7),id:'legacy-a'}],userList:[]};
  try {
    for(const u of ['a','b'])await store.ensure(u,()=>sample);
    assert.deepEqual((await store.items('a','default')).list.map(t=>t.libraryEntryId),['legacy-a',7,'7']);
    assert.equal(await store.removeTrack('a','default',7),2);
    assert.equal(await store.removeTrack('a','default',7),2);
    assert.equal((await store.items('a','default',1,1,1)).list[0].libraryEntryId,'7');
    assert.equal(await store.removeTrack('a','default','legacy-a'),1);
    assert.equal((await store.items('a','love')).total,1);
    assert.equal((await store.items('b','default')).total,3);
  } finally {await store.close();}
});

test('deleted built-ins stay hidden after sync, saved playlist artwork survives refresh',async()=>{
  const store=await createLibraryStore(':memory:');
  const art='https://p1.music.126.net/example.jpg',cover='https://p2.music.126.net/track.jpg';
  const data={defaultList:[track(1)],loveList:[track(2)],userList:[]};
  try {
    await store.ensure('a',()=>data);
    await store.addList('a','mine','网络歌单',art);
    for(const id of ['default','love'])await store.removeList('a',id);
    const empty={defaultList:[],loveList:[],userList:[{id:'mine',name:'网络歌单',list:[{...track(2),img:cover}]}]};
    await store.force('a',()=>empty);
    assert.equal(await store.items('a','default'),null);
    const lists=(await store.lists('a')).lists;
    assert.deepEqual(lists.map(x=>x.id),['mine']);assert.equal(lists[0].img,art);assert.equal(lists[0].fallback,cover);
    await store.append('a','love',[track(3)]);
    assert.deepEqual((await store.lists('a')).lists.map(x=>x.id),['love','mine']);
    await store.force('a',()=>({...empty,defaultList:[track(4)]}));
    assert((await store.lists('a')).lists.some(x=>x.id==='default'));
  } finally {await store.close();}
});

test('newest pin wins across sync, retries, accounts and unpinning',async()=>{
  const db=await createLibraryStore(':memory:');
  const order=async user=>(await db.lists(user)).lists.map(list=>list.id);
  try {
    for(const user of ['a','b'])await db.ensure(user,()=>library(2));
    const first=await db.setPinned('a','love',true);
    const second=await db.setPinned('a','mine',true);
    assert(second>first);
    assert.equal(await db.setPinned('a','love',true),first);
    await db.force('a',()=>library(2));
    assert.deepEqual(await order('a'),['mine','love','default']);
    assert.deepEqual(await order('b'),['default','love','mine']);
    assert.equal((await db.items('a','mine')).pinRank,second);
    await db.setPinned('a','love',false);
    await db.setPinned('a','love',true);
    assert.deepEqual(await order('a'),['love','mine','default']);
    await db.setPinned('a','mine',false);
    assert.deepEqual(await order('a'),['love','default','mine']);
    await db.removeList('a','love');
    await assert.rejects(db.setPinned('a','love',true),{status:404});
    await db.append('a','love',[track(1)]);
    assert.deepEqual(await order('a'),['default','love','mine']);
    assert.equal((await db.items('a','love')).pinRank,0);
    await assert.rejects(db.setPinned('other','mine',true),{status:404});
  }finally{await db.close();}
});
