import { openDatabase } from '../shared/database.mjs';
import { coverUrl, plainSong } from './music/music-core.mjs';
export async function createLibraryStore(path, {
  clock = Date.now,
  ttl = 300000
} = {}) {
  const db = await openDatabase(path, {
    schema: 'music_cache'
  });
  await db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; PRAGMA max_page_count=32768; PRAGMA journal_size_limit=8388608; PRAGMA wal_autocheckpoint=256;');
  await db.exec(`CREATE TABLE IF NOT EXISTS library_users(user_id TEXT PRIMARY KEY,synced_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS library_lists(user_id TEXT NOT NULL,list_id TEXT NOT NULL,name TEXT NOT NULL,position INTEGER NOT NULL,total INTEGER NOT NULL,cover TEXT,PRIMARY KEY(user_id,list_id));
 CREATE TABLE IF NOT EXISTS library_tracks(user_id TEXT NOT NULL,list_id TEXT NOT NULL,position INTEGER NOT NULL,song_json TEXT NOT NULL,PRIMARY KEY(user_id,list_id,position));
 CREATE TABLE IF NOT EXISTS playlist_settings(user_id TEXT NOT NULL,list_id TEXT NOT NULL,hidden INTEGER NOT NULL DEFAULT 0,art TEXT,PRIMARY KEY(user_id,list_id));
 CREATE INDEX IF NOT EXISTS library_list_order ON library_lists(user_id,position);`);
  await db.transaction(async () => {
    const columns = await db.prepare('PRAGMA table_info(playlist_settings)').all();
    if (!columns.some(column => column.name === 'pin_rank')) {
      await db.exec('ALTER TABLE playlist_settings ADD COLUMN pin_rank INTEGER NOT NULL DEFAULT 0');
    }
  });
  const pending = new Map(),
    attempts = new Map(),
    versions = new Map();
  const synced = db.prepare('SELECT synced_at FROM library_users WHERE user_id=?');
  async function evict(user, incoming) {
    let total = Number((await db.prepare('SELECT COALESCE(SUM(total),0) n FROM library_lists WHERE user_id<>?').get(user)).n),
      users = Number((await db.prepare('SELECT COUNT(*) n FROM library_users').get()).n);
    for (const old of await db.prepare('SELECT user_id FROM library_users WHERE user_id<>? ORDER BY synced_at').all(user)) {
      if (total + incoming <= 120000 && users < 100) break;
      total -= Number((await db.prepare('SELECT COALESCE(SUM(total),0) n FROM library_lists WHERE user_id=?').get(old.user_id)).n);
      for (const table of ['library_tracks', 'library_lists', 'library_users']) await db.prepare('DELETE FROM ' + table + ' WHERE user_id=?').run(old.user_id);
      attempts.delete(old.user_id);
      versions.delete(old.user_id);
      users--;
    }
  }
  // Bind only values. 128 rows use at most 512 parameters on both supported databases.
  async function insertTracks(user, id, tracks, start, normalize) {
    const batchSize = 128;
    for (let offset = 0; offset < tracks.length; offset += batchSize) {
      const batch = tracks.slice(offset, offset + batchSize);
      const values = batch.flatMap((track, index) => [
        user, id, start + offset + index, JSON.stringify({...(normalize ? plainSong(track) : track), libraryEntryId:track.id ?? null})
      ]);
      const placeholders = batch.map(() => '(?,?,?,?)').join(',');
      await db.prepare('INSERT INTO library_tracks(user_id,list_id,position,song_json) VALUES ' + placeholders).run(...values);
    }
  }
  async function replace(user, data, generation) {
    const lists = [{
      id: 'default',
      name: '默认歌单',
      list: data.defaultList || []
    }, {
      id: 'love',
      name: '我的收藏',
      list: data.loveList || []
    }, ...(data.userList || [])];
    const putList = db.prepare('INSERT INTO library_lists VALUES(?,?,?,?,?,?)');
    return await db.transaction(async () => {
      if ((versions.get(user) || 0) !== generation) return;
      await evict(user, lists.reduce((n, l) => n + (l.list || l.musicList || []).length, 0));
      await db.prepare('DELETE FROM library_tracks WHERE user_id=?').run(user);
      await db.prepare('DELETE FROM library_lists WHERE user_id=?').run(user);
      let order = 0;
      for (const list of lists) {
        const tracks = list.list || list.musicList || [];
        const firstCover = coverUrl(list.img) || tracks.map(t => coverUrl(t.img) || coverUrl(t.meta?.picUrl)).find(Boolean) || '';
        await putList.run(user, String(list.id), list.name || '我的歌单', order++, tracks.length, firstCover);
        await insertTracks(user, String(list.id), tracks, 0, true);
      }
      await db.prepare(`DELETE FROM playlist_settings WHERE user_id=? AND (
        (hidden=1 AND list_id IN (SELECT list_id FROM library_lists WHERE user_id=? AND total>0))
        OR (hidden=0 AND list_id NOT IN (SELECT list_id FROM library_lists WHERE user_id=?)))`).run(user,user,user);
      await db.prepare('INSERT INTO library_users VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET synced_at=excluded.synced_at').run(user, clock());
    });
  }
  function refresh(user, loader) {
    if (pending.has(user)) return pending.get(user);
    const generation = versions.get(user) || 0;
    attempts.set(user, clock());
    const task = Promise.resolve().then(loader).then(async data => {
      if ((versions.get(user) || 0) === generation) await replace(user, data, generation);
    });
    pending.set(user, task);
    task.then(() => pending.delete(user), () => pending.delete(user));
    return task;
  }
  return {
    async ensure(user, loader) {
      const row = await synced.get(user);
      if (!row || !row.synced_at) {
        await refresh(user, loader);
        return;
      }
      if (clock() - row.synced_at > ttl && clock() - (attempts.get(user) || 0) > ttl) void refresh(user, loader).catch(() => {});
    },
    async force(user, loader) {
      if (pending.has(user)) await pending.get(user).catch(() => {});
      await refresh(user, loader);
    },
    async hiddenBuiltins(user) {
      return (await db.prepare('SELECT list_id FROM playlist_settings WHERE user_id=? AND hidden=1').all(user)).map(row=>row.list_id);
    },
    async lists(user) {
      const trackImage=db.pool ? "(t.song_json::jsonb)->>'img'" : "t.song_json->>'img'";
      return {
        lists: await db.prepare(`SELECT l.list_id AS id,l.name,l.total,l.position,COALESCE(p.pin_rank,0) AS "pinRank",COALESCE(p.art,NULLIF(l.cover,''),'') AS img,
          COALESCE((SELECT ${trackImage} FROM library_tracks t WHERE t.user_id=l.user_id AND t.list_id=l.list_id
            AND ${trackImage}<>'' AND ${trackImage}<>COALESCE(p.art,l.cover,'') ORDER BY t.position LIMIT 1),'') AS fallback
          FROM library_lists l LEFT JOIN playlist_settings p ON p.user_id=l.user_id AND p.list_id=l.list_id
          WHERE l.user_id=? AND COALESCE(p.hidden,0)=0 ORDER BY COALESCE(p.pin_rank,0) DESC,l.position`).all(user),
        updatedAt: (await synced.get(user))?.synced_at || 0
      };
    },
    async items(user, id, page = 1, limit = 100, start = null) {
      const info = await db.prepare('SELECT l.list_id AS id,l.name,l.total,COALESCE(p.pin_rank,0) AS "pinRank" FROM library_lists l LEFT JOIN playlist_settings p ON p.user_id=l.user_id AND p.list_id=l.list_id WHERE l.user_id=? AND l.list_id=? AND COALESCE(p.hidden,0)=0').get(user, id);
      if (!info) return null;
      page = Math.max(1, Math.floor(page) || 1);
      limit = Math.min(200, Math.max(1, Math.floor(limit) || 100));
      const offset = Number.isSafeInteger(start) && start>=0 ? start : (page - 1) * limit;
      return {
        ...info,
        page,
        list: (await db.prepare('SELECT song_json FROM library_tracks WHERE user_id=? AND list_id=? ORDER BY position LIMIT ? OFFSET ?').all(user, id, limit, offset)).map(r => JSON.parse(r.song_json)),
        hasMore: offset + limit < info.total
      };
    },
    async allItems(user, id) {
      return (await db.prepare('SELECT song_json FROM library_tracks WHERE user_id=? AND list_id=? ORDER BY position').all(user, id)).map(r => JSON.parse(r.song_json));
    },
    async addList(user, id, name, art='') {
      versions.set(user, (versions.get(user) || 0) + 1);
      await db.transaction(async () => {
        await db.prepare('INSERT OR IGNORE INTO library_lists VALUES(?,?,?,?,?,?)').run(user, id, name, Number((await db.prepare('SELECT COALESCE(MAX(position),0)+1 AS n FROM library_lists WHERE user_id=?').get(user)).n), 0, '');
        if (art) await db.prepare('INSERT INTO playlist_settings(user_id,list_id,art) VALUES(?,?,?) ON CONFLICT(user_id,list_id) DO UPDATE SET art=excluded.art').run(user,id,art);
      });
    },
    async setPinned(user, id, pinned) {
      return db.transaction(async () => {
        const row = await db.prepare(`SELECT COALESCE(p.pin_rank,0) AS rank FROM library_lists l
          LEFT JOIN playlist_settings p ON p.user_id=l.user_id AND p.list_id=l.list_id
          WHERE l.user_id=? AND l.list_id=? AND COALESCE(p.hidden,0)=0`).get(user,id);
        if (!row) throw Object.assign(new Error('歌单不存在'), {status:404});
        if (Boolean(row.rank) === pinned) return row.rank;
        const rank = pinned ? (await db.prepare('SELECT COALESCE(MAX(pin_rank),0)+1 AS rank FROM playlist_settings WHERE user_id=?').get(user)).rank : 0;
        await db.prepare(`INSERT INTO playlist_settings(user_id,list_id,pin_rank) VALUES(?,?,?)
          ON CONFLICT(user_id,list_id) DO UPDATE SET pin_rank=excluded.pin_rank`).run(user,id,rank);
        return rank;
      });
    },
    async removeList(user, id) {
      versions.set(user, (versions.get(user) || 0) + 1);
      return db.transaction(async () => {
        await db.prepare('DELETE FROM library_tracks WHERE user_id=? AND list_id=?').run(user, id);
        if (id==='default' || id==='love') {
          await db.prepare('UPDATE library_lists SET total=0,cover=NULL WHERE user_id=? AND list_id=?').run(user,id);
          await db.prepare('INSERT INTO playlist_settings(user_id,list_id,hidden) VALUES(?,?,1) ON CONFLICT(user_id,list_id) DO UPDATE SET hidden=1,art=NULL,pin_rank=0').run(user,id);
        } else {
          await db.prepare('DELETE FROM library_lists WHERE user_id=? AND list_id=?').run(user, id);
          await db.prepare('DELETE FROM playlist_settings WHERE user_id=? AND list_id=?').run(user,id);
        }
      });
    },
    async removeTrack(user,id,entryId) {
      versions.set(user,(versions.get(user)||0)+1);
      return db.transaction(async () => {
        const field = db.pool ? "(song_json::jsonb)->'libraryEntryId'=CAST(? AS jsonb)" : "song_json->'libraryEntryId'=?";
        await db.prepare('DELETE FROM library_tracks WHERE user_id=? AND list_id=? AND '+field).run(user,id,JSON.stringify(entryId));
        const left=Number((await db.prepare('SELECT COUNT(*) n FROM library_tracks WHERE user_id=? AND list_id=?').get(user,id)).n);
        await db.prepare('UPDATE library_lists SET total=?,cover=NULL WHERE user_id=? AND list_id=?').run(left,user,id);
        return left;
      });
    },
    async append(user, id, tracks, art='') {
      versions.set(user, (versions.get(user) || 0) + 1);
      return await db.transaction(async () => {
        const start = Number((await db.prepare('SELECT COALESCE(MAX(position),-1)+1 AS n FROM library_tracks WHERE user_id=? AND list_id=?').get(user, id)).n);
        await insertTracks(user, id, tracks, start, false);
        if (tracks.length) await db.prepare('DELETE FROM playlist_settings WHERE user_id=? AND list_id=? AND hidden=1').run(user,id);
        if (start===0 && art && tracks.length) await db.prepare('INSERT INTO playlist_settings(user_id,list_id,art) VALUES(?,?,?) ON CONFLICT(user_id,list_id) DO UPDATE SET art=COALESCE(playlist_settings.art,excluded.art)').run(user,id,art);
        await db.prepare('UPDATE library_lists SET total=(SELECT COUNT(*) FROM library_tracks WHERE user_id=? AND list_id=?) WHERE user_id=? AND list_id=?').run(user, id, user, id);
      });
    },
    async invalidate(user) {
      versions.set(user, (versions.get(user) || 0) + 1);
      await db.prepare('UPDATE library_users SET synced_at=0 WHERE user_id=?').run(user);
      attempts.delete(user);
    },
    async close() {
      await db.close();
    }
  };
}
