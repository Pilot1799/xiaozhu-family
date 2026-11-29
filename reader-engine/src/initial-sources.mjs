import { readFileSync } from 'node:fs';
import { get, getSetting, setSetting, tx } from './db.mjs';
import { upsertSource } from './source.mjs';

// Keep the owner's edits, including an intentionally empty source list after first use.
export function initializeSources(filename) {
  const marker = 'family_initial_sources_v1';
  return tx(() => {
    if (getSetting(marker)) return;
    if (!get('SELECT 1 FROM sources LIMIT 1')) {
      const sources = JSON.parse(readFileSync(filename, 'utf8'));
      if (!Array.isArray(sources) || !sources.length) throw Error('初始书源文件为空');
      for (const source of sources) {
        const result = upsertSource(source);
        if (result.action !== 'added') throw Error('初始书源无效或重复');
      }
    }
    setSetting(marker, true);
  });
}
