import { withLibraryMutation, readDirectory, checkPlaylistSlot, checkSongGrowth, isOwnedList } from './quotas.mjs';
import { getLibraryStore, loadLibrary } from './library.mjs';
import { musicAuthHeaders } from './sso.mjs';
import { coverUrl, plainSong, SOURCES, songKey } from './music/music-core.mjs';
const upstream = process.env.LEGACY_MUSIC_ORIGIN || 'http://127.0.0.1:19527';
const json = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
};
async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2000000) throw Object.assign(new Error('请求过大'), {
      status: 413
    });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks));
}
async function upstreamRequest(path, headers, data) {
  const response = await fetch(upstream + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      ...headers,
      Accept: 'application/json',
      ...(data ? {
        'Content-Type': 'application/json'
      } : {})
    },
    ...(data ? {
      body: JSON.stringify(data)
    } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(12000)
  });
  const text = await response.text();
  if (text.length > 2000000) throw new Error('歌单数据过大');
  if (!response.ok) throw new Error('歌单暂时无法保存，请重试');
  return text;
}
export async function handlePlaylists(req, res, url) {
  if (!['/api/pig/playlists', '/api/pig/playlists/add', '/api/pig/playlists/pin', '/api/pig/playlists/delete', '/api/pig/playlists/remove-song'].includes(url.pathname)) return false;
  try {
    if (req.method !== 'POST') return json(res, 405, {
      error: '请通过歌单按钮操作'
    }), true;
    if (!['https://' + req.headers.host, 'http://' + req.headers.host].includes(req.headers.origin)) return json(res, 403, {
      error: '请从当前页面提交'
    }), true;
    const headers = await musicAuthHeaders(req),
      data = await body(req),
      user = headers['x-user-name'],
      library = await getLibraryStore();
    const art=typeof data.cover==='string' && data.cover.length<=4096 ? coverUrl(data.cover) : '';
    await withLibraryMutation(user, async () => {
      if (['/api/pig/playlists/delete','/api/pig/playlists/remove-song'].includes(url.pathname)) {
        const id = data.id;
        if (typeof id !== 'string' || !id || id.length > 150 || !isOwnedList(id)) {
          throw Object.assign(new Error('请选择自己的歌单'), {status: 400});
        }
        const removeEntries = async songIds => {
          const response = await upstreamRequest('/api/music/user/list/remove',headers,{listId:id,songIds});
          if (response.trim()!=='删除成功') throw Object.assign(new Error('歌曲移除失败，请重试'),{status:502});
        };
        if (url.pathname.endsWith('/remove-song')) {
          const entryId=data.entryId;
          if (!(typeof entryId==='string' && entryId.length>0 && entryId.length<=512 || Number.isSafeInteger(entryId))) throw new Error('歌曲编号无效，请刷新歌单');
          await removeEntries([entryId]);
          const total=await library.removeTrack(user,id,entryId);
          json(res,200,{ok:true,total});
          return;
        }
        if (id==='default' || id==='love') {
          const native=await loadLibrary(headers);
          const tracks=id==='default'?native.defaultList:(native.loveList??[]);
          if (!Array.isArray(tracks) || tracks.some(t=>t.id==null)) throw new Error('歌单读取失败，请重试');
          if (tracks.length) await removeEntries(tracks.map(t=>t.id));
          await library.removeList(user,id);
          json(res,200,{ok:true});
          return;
        }
        // The native service checks ownership inside the authenticated user's library.
        const params = new URLSearchParams({id, f: 'json', v: '1.16.1', c: 'pig-web'});
        const result = JSON.parse(await upstreamRequest('/rest/deletePlaylist.view?' + params, headers))['subsonic-response'];
        // Code 70 means it is already absent. A retry still has to clear the read cache.
        if (result?.status !== 'ok' && Number(result?.error?.code) !== 70) {
          throw Object.assign(new Error('删除未完成，请稍后重试'), {status: 502});
        }
        await library.removeList(user, id);
        json(res, 200, {ok: true});
        return;
      }
      await library.ensure(user, async () => await loadLibrary(headers));
      if (url.pathname === '/api/pig/playlists/pin') {
        if (typeof data.id !== 'string' || !data.id || data.id.length > 150 || typeof data.pinned !== 'boolean') {
          throw Object.assign(new Error('歌单或置顶选项无效'), {status:400});
        }
        const pinRank = await library.setPinned(user,data.id,data.pinned);
        json(res,200,{pinRank});
        return;
      }
      if (url.pathname === '/api/pig/playlists') {
        if (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 60) throw new Error('请输入 1–60 字的歌单名称');
        const lists = await readDirectory(new URLSearchParams({
          u: user
        }), {
          headers
        });
        await checkPlaylistSlot(lists,()=>library.hiddenBuiltins(user));
        const result = JSON.parse(await upstreamRequest('/rest/createPlaylist.view?' + new URLSearchParams({
          f: 'json',
          v: '1.16.1',
          c: 'pig-web',
          name: data.name.trim()
        }), headers))['subsonic-response'];
        if (result?.status !== 'ok' || !result.playlist?.id) throw new Error('新建歌单暂时失败，请重试');
        await library.addList(user, result.playlist.id, result.playlist.name, art);
        json(res, 200, {
          id: result.playlist.id,
          name: result.playlist.name
        });
      } else {
        const incoming = Array.isArray(data.songs) ? data.songs : [data.song];
        if (typeof data.id !== 'string' || data.id.length > 150 || !incoming.length || incoming.length > 2000 || incoming.some(s => !s || !SOURCES.includes(s.source) || typeof s.name !== 'string')) throw new Error('歌曲或歌单无效');
        const list = await library.items(user, data.id);
        if (!list) throw Object.assign(new Error('这个歌单不存在'), {
          status: 404
        });
        const existing = await library.allItems(user, data.id),
          ids = new Set(existing.map(s => s.id)),
          keys = new Set(existing.map(songKey)),
          add = [];
        for (const value of incoming) {
          const song = plainSong(value);
          delete song.libraryEntryId;
          if (Buffer.byteLength(JSON.stringify(song)) > 4096) throw new Error('单首歌曲信息过大，请重新搜索后添加');
          if (!song.songmid || song.songmid.length > 200) throw new Error('歌曲编号无效');
          if (ids.has(song.id) || keys.has(songKey(song))) continue;
          ids.add(song.id);
          keys.add(songKey(song));
          add.push(song);
        }
        if (add.length) {
          const lists = await readDirectory(new URLSearchParams({
              u: user
            }), {
              headers
            }),
            actual = lists.find(l => l.id === data.id);
          if (!actual) throw new Error('这个歌单不存在');
          if (data.id==='default'||data.id==='love') await checkPlaylistSlot(lists,()=>library.hiddenBuiltins(user),data.id);
          checkSongGrowth(Number(actual.songCount), Number(actual.songCount) + add.length);
          const result = await upstreamRequest('/api/music/user/list/add', headers, {
            listId: data.id,
            musicInfos: add,
            location: 'bottom'
          });
          if (result.trim() !== '添加成功') throw new Error('歌曲暂时没有保存成功，请重试');
          await library.append(user, data.id, add, art);
        }
        json(res, 200, {
          ok: true,
          added: add.length,
          skipped: incoming.length - add.length,
          alreadyAdded: !add.length
        });
      }
    });
  } catch (e) {
    json(res, e.status || 400, {
      error: e.message || '歌单操作暂不可用'
    });
  }
  return true;
}
