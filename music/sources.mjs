import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { SOURCES } from './music/music-core.mjs';

// 家庭版音乐五源开关：默认取 PIG_MUSIC_SOURCES（逗号分隔，如 wy,tx,kw,kg,mg），
// 机主在后台改动后持久化到 MUSIC_SOURCE_CONFIG 指向的 JSON 文件（compose 挂 /data）。
// 不改 music-native 解析脚本；聚合搜索/合并只走启用源。

const configFile = process.env.MUSIC_SOURCE_CONFIG || '/data/music-sources.json';

const parseList = value => String(value || '')
  .split(',')
  .map(item => item.trim().toLowerCase())
  .filter(Boolean);

const envSources = () => {
  const fromEnv = parseList(process.env.PIG_MUSIC_SOURCES);
  const sources = fromEnv.filter(source => SOURCES.includes(source));
  return sources.length ? [...new Set(sources)] : [...SOURCES];
};

let cached;
let cachedAt = 0;

export async function enabledSources() {
  try {
    const raw = await readFile(configFile, 'utf8');
    const data = JSON.parse(raw);
    if (Array.isArray(data.sources)) {
      const sources = data.sources.filter(source => SOURCES.includes(source));
      if (sources.length) return [...new Set(sources)];
    }
  } catch {
    // 配置文件不存在或损坏时回落到环境变量。
  }
  const sources = envSources();
  const now = Date.now();
  if (now - cachedAt > 60_000 || cached?.join() !== sources.join()) {
    cached = sources;
    cachedAt = now;
  }
  return cached;
}

export async function setEnabledSources(sources) {
  if (!Array.isArray(sources) || !sources.length) throw Object.assign(Error('至少保留一个启用音源'), { status: 400 });
  const clean = [...new Set(sources.map(source => String(source).trim().toLowerCase()))];
  if (clean.some(source => !SOURCES.includes(source))) throw Object.assign(Error('包含未知的音源'), { status: 400 });
  const body = JSON.stringify({ sources: clean, updated: Date.now() });
  await mkdir(dirname(configFile), { recursive: true });
  const temp = configFile + '.tmp';
  await writeFile(temp, body, 'utf8');
  await rename(temp, configFile);
  cached = clean;
  cachedAt = Date.now();
  return clean;
}

// 对每个启用源跑一次真实搜索＋（有凭据时）解析，回人话结果。
// 凭据来自机主账号关联的 LX 音乐账号（accounts 后台转发 x-user-name/x-user-token）。
export async function testSources({ fetcher = fetch, credentials = null } = {}) {
  const upstream = process.env.LEGACY_MUSIC_ORIGIN || 'http://127.0.0.1:19527';
  const sources = await enabledSources();
  const results = await Promise.all(sources.map(async source => {
    const started = Date.now();
    const result = { source, searchOk: false, parseOk: null, note: '', ms: 0 };
    try {
      const search = await fetcher(upstream + '/api/music/search?' + new URLSearchParams({
        name: '周杰伦',
        source,
        type: 'song',
        page: '1',
        limit: '5'
      }), { signal: AbortSignal.timeout(12000) });
      if (!search.ok || !search.headers.get('content-type')?.includes('json')) throw Error(search.ok ? '源服务响应异常' : 'HTTP ' + search.status);
      const data = await search.json();
      const list = Array.isArray(data) ? data : data.list || [];
      if (!list.length) throw Error('搜索没有返回结果');
      result.searchOk = true;
      result.sample = `${list[0].singer || ''} ${list[0].name || ''}`.trim() || '未知歌曲';
      if (!credentials) {
        result.note = '搜索正常；解析未验证（机主账号未关联音乐账号）';
      } else {
        try {
          let lastError = '';
          for (const quality of ['320k', '128k']) {
            const parse = await fetcher(upstream + '/api/music/url', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-user-name': credentials.username,
                'x-user-token': credentials.token
              },
              body: JSON.stringify({ songInfo: { ...list[0], source }, quality }),
              signal: AbortSignal.timeout(20000)
            });
            const data = await parse.json().catch(() => ({}));
            if (parse.ok && typeof data.url === 'string' && /^https?:/.test(data.url)) {
              result.parseOk = true;
              result.note = `搜索并解析成功（${result.sample}，${quality}）`;
              break;
            }
            lastError = data.error || 'HTTP ' + parse.status;
          }
          if (!result.parseOk) {
            result.parseOk = false;
            result.note = `搜索正常（${result.sample}），解析失败：${lastError}`;
          }
        } catch (e) {
          result.parseOk = false;
          result.note = `搜索正常（${result.sample}），解析失败：${e.name === 'TimeoutError' ? '超时' : '源服务无响应'}`;
        }
      }
      if (!result.note) result.note = `搜索正常（${result.sample}）`;
    } catch (e) {
      result.note = '搜索失败：' + (e.name === 'TimeoutError' ? '超时' : e.message || '源服务无响应');
    }
    result.ms = Date.now() - started;
    return result;
  }));
  return results;
}
