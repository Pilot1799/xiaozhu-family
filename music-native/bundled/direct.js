/**
 * @name 北京国内 MP3
 * @description 酷我直连、网易国内线路及QQ备用；MP3优先，失败时可回退真实FLAC；验证文件头与类型，不设文件大小上限。
 * @version 1.1.0
 * @author 私人音乐服务
 */
(function () {
  'use strict';
  const {request, on, send, EVENT_NAMES} = globalThis.lx;
  const cache = new Map();
  const pending = new Map();
  const ua = 'Mozilla/5.0';
  function query(data) {
    return Object.keys(data).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(data[k])).join('&');
  }
  function http(url, options) {
    return new Promise((resolve, reject) => {
      let done = false;
      let abort;
      const finish = (err, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) reject(err); else resolve(value);
      };
      const timer = setTimeout(() => {
        finish(new Error('音源请求超时'));
        if (typeof abort === 'function') abort();
      }, 2800);
      try {
        abort = request(url, Object.assign({method:'GET', timeout:2500, headers:{'User-Agent':ua}}, options || {}), (err, response, body) => {
          if (err) return finish(new Error('音源连接失败'));
          response = response || {};
          if (response.body === undefined) response.body = body;
          if (Number(response.statusCode) >= 400) return finish(new Error('音源不可用'));
          finish(null, response);
        });
      } catch (e) { finish(e); }
    });
  }
  function extract(value) {
    if (typeof value === 'string') {
      if (/^https?:\/\//.test(value)) return value;
      try { return extract(JSON.parse(value)); } catch (_) { return ''; }
    }
    if (!value || typeof value !== 'object') return '';
    return extract(value.url) || extract(value.music_url) || extract(value.data);
  }
  async function fromJson(url, options) {
    const response = await http(url, options);
    const audio = extract(response.body);
    if (!audio) throw new Error('这首歌暂无可用链接');
    return audio;
  }
  // Validate actual audio bytes; never relabel FLAC as MP3 or accept HTML/error payloads.
  async function verify(url, info, quality) {
    url = url.replace(/^http:/,'https:');
    if (!/^https:\/\//.test(url)) throw new Error('拒绝非HTTPS音频链接');
    const response = await http(url, {method:'GET',headers:{'User-Agent':ua,Range:'bytes=0-131071'}});
    const headers = response.headers || {};
    const get = name => String(headers[Object.keys(headers).find(k => k.toLowerCase() === name)] || '');
    const mime = get('content-type').toLowerCase().split(';')[0].trim();
    const raw = response.body;
    const data = Buffer.isBuffer(raw) ? raw : raw instanceof Uint8Array ? Buffer.from(raw) : raw && raw.type === 'Buffer' && Array.isArray(raw.data) ? Buffer.from(raw.data) : null;
    if (!data || data.length < 16) throw new Error('音频内容不是有效二进制数据');
    const lossless = quality === 'flac' || quality === 'flac24bit';
    const isFlac = data.subarray(0,4).toString('ascii') === 'fLaC';
    let offset = 0;
    if (data.subarray(0,3).toString('ascii') === 'ID3') offset = 10 + ((data[6]&127)*2097152 + (data[7]&127)*16384 + (data[8]&127)*128 + (data[9]&127));
    const mpeg = offset+4 <= data.length && data[offset] === 255 && (data[offset+1]&224) === 224 && ((data[offset+1]>>1)&3) === 1 && ((data[offset+1]>>3)&3) !== 1 && ((data[offset+2]>>4)&15) > 0 && ((data[offset+2]>>4)&15) < 15 && ((data[offset+2]>>2)&3) !== 3;
    const generic = mime === 'application/octet-stream' || mime === 'binary/octet-stream';
    if (lossless) {
      if (!isFlac || !(['audio/flac','audio/x-flac'].includes(mime) || generic)) throw new Error('返回音频不是类型一致的FLAC');
      // STREAMINFO duration avoids accepting a preview as a complete track.
      if ((data[4]&127) !== 0 || data.length < 42) throw new Error('FLAC元数据无效');
      const rate = (data[18]<<12) | (data[19]<<4) | (data[20]>>4);
      const samples = (data[21]&15)*4294967296 + data.readUInt32BE(22);
      const actualSeconds = samples / rate;
      const expected = String(info && info.interval || '0').split(':').reduce((n,x) => n*60+Number(x),0);
      if (!rate || !samples || (expected > 0 && actualSeconds < expected*0.8)) throw new Error('拒绝FLAC试听片段或错误时长');
    } else {
      if (!mpeg || !(['audio/mpeg','audio/mp3'].includes(mime) || generic)) throw new Error('返回音频不是类型一致的MP3');
      const version = (data[offset+1]>>3)&3;
      const rate = [44100,48000,32000][(data[offset+2]>>2)&3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
      const samples = version === 3 ? 1152 : 576;
      const mono = (data[offset+3]>>6) === 3;
      const xing = offset + 4 + ((data[offset+1]&1) ? 0 : 2) + (version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17));
      let duration = 0;
      if (xing+12 <= data.length && ['Xing','Info'].includes(data.subarray(xing,xing+4).toString('ascii')) && (data.readUInt32BE(xing+4)&1)) duration = data.readUInt32BE(xing+8)*samples/rate;
      const expected = String(info && info.interval || '0').split(':').reduce((n,x) => n*60+Number(x),0);
      const range = get('content-range').match(/\/(\d+)$/);
      const total = range ? Number(range[1]) : response.statusCode === 200 ? Number(get('content-length')) : 0;

      if (!duration && total > 0) {
        const bi = data[offset+2]>>4;
        const bitrate = (version === 3 ? [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320] : [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[bi]*1000;
        let cursor = offset, consistent = 0;
        while (cursor+4 < data.length && consistent < 6) {
          if (data[cursor] !== 255 || (data[cursor+1]&254) !== (data[offset+1]&254) || data[cursor+2]>>4 !== bi || (data[cursor+2]&12) !== (data[offset+2]&12)) break;
          consistent++;
          cursor += Math.floor((version === 3 ? 144 : 72)*bitrate/rate) + ((data[cursor+2]>>1)&1);
        }
        if (consistent >= 6) duration = Math.max(0,total-offset)*8/bitrate;
      }
      // A generous 8kbps lower bound rejects obvious clips, not legitimate large/variable bitrate files.
      if ((duration > 0 && expected > 0 && duration < expected*0.8) || (total > 0 && expected > 0 && total < expected*1000)) throw new Error('拒绝MP3试听片段或错误时长');

    }
    // There is deliberately no upper file-size/bitrate limit and no HEAD-only dependency.
    return url;
  }
  async function netease(id, quality, info) {
    const params = {url:id, level:quality === 'flac24bit' ? 'hires' : quality === 'flac' ? 'lossless' : quality === '320k' ? 'exhigh' : 'standard', type:'json'};
    const tasks = [
      fromJson('https://api.yutangxiaowu.cn/api/music/Song_V1?' + query(params)).then(u => verify(u,info,quality)),
      fromJson('https://metings.qjqq.cn/Song_V1', {method:'POST',headers:{'User-Agent':ua,'Content-Type':'application/x-www-form-urlencoded'},body:query(params)}).then(u => verify(u,info,quality))
    ];
    return Promise.any(tasks).catch(async () => {
      if (quality === '128k') return verify('https://music.163.com/song/media/outer/url?id=' + id + '.mp3',info,quality);
      throw new Error('网易国内线路暂时无此歌曲');
    });
  }
  async function resolve(source, info, quality) {
    if (!['128k','320k','flac','flac24bit'].includes(quality)) throw new Error('未支持的音质请求');
    const id = String(info.songmid || info.id || info.rid || info.mid || '').replace(/^MUSIC_/,'');
    if (!/^[a-zA-Z0-9]+$/.test(id)) throw new Error('缺少正确的歌曲编号');
    const key = source + ':' + id + ':' + quality;
    const previous = cache.get(key);
    if (previous && Date.now()-previous.at < 120000) return previous.url;
    if (pending.has(key)) return pending.get(key);
    const work = (async () => {
      let url;
      if (source === 'kw') {
        try {
          url = await fromJson('http://nmobi.kuwo.cn/mobi.s?' + query({f:'web',user:0,source:'kwplayerhd_ar_1.1.4.5_tianbao_T1A_qirui.apk',type:'convert_url_with_sign',rid:id,br:quality === 'flac24bit' ? '4000kflac' : quality === 'flac' ? '2000kflac' : quality === '320k' ? '320kmp3' : '128kmp3'}));
          url = await verify(url,info,quality);
        } catch (_) {
          url = await fromJson('https://c.wwwweb.top/music/url',{method:'POST',headers:{'User-Agent':'lx-music-mobile/2.0.0','Content-Type':'application/json'},body:JSON.stringify({source:'kw',musicId:id,quality:quality})});
          url = await verify(url,info,quality);
        }
      } else if (source === 'wy') {
        url = await netease(id,quality,info);
      } else if (source === 'tx') {
        if (quality !== '320k') throw new Error('QQ备用线路仅提供320k MP3');
        url = await fromJson('https://music.lzmhhh.com/api/music/url',{method:'POST',headers:{'User-Agent':ua,'Content-Type':'application/x-www-form-urlencoded',Referer:'https://music.lzmhhh.com/'},body:query({id:id,type:'qq'})});
        url = await verify(url,info,quality);
      } else { throw new Error('未启用此平台'); }
      cache.set(key,{url:url,at:Date.now()});
      while (cache.size > 200) cache.delete(cache.keys().next().value);
      return url;
    })();
    pending.set(key,work);
    try { return await work; } finally { pending.delete(key); }
  }
  on(EVENT_NAMES.request, event => {
    if (!event || event.action !== 'musicUrl') return Promise.reject(new Error('只支持播放链接'));
    return resolve(event.source,event.info && event.info.musicInfo || {},event.info && event.info.type || '128k');
  });
  send(EVENT_NAMES.inited,{status:true,sources:{
    kw:{name:'酷我MP3直连',type:'music',actions:['musicUrl'],qualitys:['128k','320k','flac','flac24bit']},
    wy:{name:'网易国内MP3',type:'music',actions:['musicUrl'],qualitys:['128k','320k','flac','flac24bit']},
    tx:{name:'QQ备用MP3',type:'music',actions:['musicUrl'],qualitys:['320k']}
  }});
})();
