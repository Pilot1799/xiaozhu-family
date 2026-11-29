import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlaylistSlot, checkNewPlaylist, checkSongGrowth, directoryLists, guardNativeMutation, withLibraryMutation } from '../quotas.mjs';
function fake({
  count = 2,
  ids = [],
  total = ids.length
} = {}) {
  return async endpoint => {
    const p = new URL(endpoint),
      method = p.pathname.split('/').at(-1).replace('.view', '');
    const data = method === 'getPlaylists' ? {
      playlists: {
        playlist: [{
          id: 'default',
          songCount: total
        }, {
          id: 'love',
          songCount: total
        }, ...Array.from({
          length: count - 2
        }, (_, i) => ({
          id: 'custom' + i,
          songCount: 0
        })), {
          id: 'lb_x',
          songCount: 5000
        }, {
          id: 'pl_x',
          songCount: 5000
        }]
      }
    } : {
      playlist: {
        id: 'default',
        songCount: ids.length,
        entry: ids.map(id => ({
          id
        }))
      }
    };
    return Response.json({
      'subsonic-response': {
        status: 'ok',
        ...data
      }
    });
  };
}
test('30 includes built-ins but excludes public and virtual lists', () => {
  assert.equal(directoryLists([{
    id: 'mine'
  }, {
    id: 'lb_x'
  }, {
    id: 'pl_x'
  }, {
    id: 'rating_1'
  }, {
    id: 'local-library'
  }]).length, 3);
  checkNewPlaylist(29);
  assert.throws(() => checkNewPlaylist(30), /最多 30/);
});
test('1000 boundary rejects growth but keeps old oversized lists editable', () => {
  checkSongGrowth(999, 1000);
  assert.throws(() => checkSongGrowth(1000, 1001), /最多 1000/);
  checkSongGrowth(1007, 1007);
  checkSongGrowth(1007, 1006);
});
test('native create rejects 31st list before source mutation', async () => {
  await assert.rejects(guardNativeMutation('createPlaylist', new URLSearchParams({
    name: 'new'
  }), {
    fetcher: fake({
      count: 30
    })
  }), /最多 30/);
});
test('native create deduplicates ids and rejects 1001 songs', async () => {
  const p = new URLSearchParams();
  for (let i = 0; i < 1001; i++) p.append('songId', 's' + i);
  await assert.rejects(guardNativeMutation('createPlaylist', p, {
    fetcher: fake()
  }), /最多 1000/);
  p.delete('songId');
  p.append('songId', 'same,same');
  await guardNativeMutation('createPlaylist', p, {
    fetcher: fake()
  });
});
test('native update counts additions after valid removal and deduplicates repeats', async () => {
  const ids = Array.from({
      length: 1000
    }, (_, i) => 's' + i),
    fetcher = fake({
      ids
    });
  const p = new URLSearchParams({
    playlistId: 'default',
    songIdToAdd: 'new'
  });
  await assert.rejects(guardNativeMutation('updatePlaylist', p, {
    fetcher
  }), /1001/);
  p.set('songIndexToRemove', '0');
  await guardNativeMutation('updatePlaylist', p, {
    fetcher
  });
  p.delete('songIndexToRemove');
  p.set('songIdToAdd', 's0,s0');
  await guardNativeMutation('updatePlaylist', p, {
    fetcher
  });
});
test('hidden entries cannot make capacity look smaller', async () => {
  await assert.rejects(guardNativeMutation('updatePlaylist', new URLSearchParams({
    playlistId: 'default',
    songIdToAdd: 'new'
  }), {
    fetcher: fake({
      ids: ['old'],
      total: 1000
    })
  }), /1001/);
});
test('favorite-star path shares the song cap', async () => {
  await assert.rejects(guardNativeMutation('star', new URLSearchParams({
    id: 'new'
  }), {
    fetcher: fake({
      ids: ['old'],
      total: 1000
    })
  }), /1001/);
});
test('removal and rename of oversized playlist remain available', async () => {
  await guardNativeMutation('updatePlaylist', new URLSearchParams({
    playlistId: 'default',
    name: 'renamed',
    songIndexToRemove: '0'
  }), {
    fetcher: fake({
      total: 1007
    })
  });
});
test('concurrent web/native mutations serialize to prevent crossing cap', async () => {
  let count = 29,
    ok = 0,
    failed = 0;
  await Promise.all([1, 2].map(() => withLibraryMutation('same', async () => {
    await Promise.resolve();
    checkNewPlaylist(count);
    count++;
    ok++;
  }).catch(() => failed++)));
  assert.equal(count, 30);
  assert.equal(ok, 1);
  assert.equal(failed, 1);
  await withLibraryMutation('same', async () => {});
});
test('a failed user mutation releases lock and different users are independent', async () => {
  await assert.rejects(withLibraryMutation('u', () => {
    throw new Error('fail');
  }));
  let done = false;
  await withLibraryMutation('u', async () => await withLibraryMutation('other', () => {
    done = true;
  }));
  assert.ok(done);
});
test('source outage fails closed instead of accepting unchecked writes', async () => {
  await assert.rejects(guardNativeMutation('createPlaylist', new URLSearchParams(), {
    fetcher: async () => new Response('down', {
      status: 503
    })
  }), /核实/);
});
test('a ninth queued write is rejected and the queue recovers', async () => {
  const {
    acquireLibraryMutation
  } = await import('../quotas.mjs');
  const release = await acquireLibraryMutation('busy');
  const pending = Array.from({
    length: 7
  }, async () => await acquireLibraryMutation('busy'));
  await assert.rejects(acquireLibraryMutation('busy'), /操作较多/);
  release();
  for (const wait of pending) (await wait)();
  (await acquireLibraryMutation('busy'))();
});
test('capacity probes omit large mutation payloads from GET headers', async () => {
  const p = new URLSearchParams({
    u: 'u',
    p: 'test',
    name: 'new'
  });
  for (let i = 0; i < 1001; i++) p.append('songId', 's' + i);
  await assert.rejects(guardNativeMutation('createPlaylist', p, {
    fetcher: async url => {
      assert.ok(url.length < 300);
      assert.ok(!new URL(url).searchParams.has('songId'));
      return fake()(url);
    }
  }), /最多 1000/);
});

test('deleting a built-in frees a slot, reviving it consumes one', async()=>{
  const lists=Array.from({length:31},(_,i)=>({id:i===0?'love':'p'+i,songCount:0}));
  await checkPlaylistSlot(lists.slice(0,30),()=>['love']);
  await assert.rejects(checkPlaylistSlot(lists,()=>['love'],'love'),/30/);
  await checkPlaylistSlot(lists,()=>['love'],'p1');
});
