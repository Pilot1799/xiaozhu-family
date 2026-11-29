import assert from 'node:assert/strict';
import test from 'node:test';
import { openDb, closeDb, get, run } from '../../reader-engine/src/db.mjs';
import { initializeSources } from '../../reader-engine/src/initial-sources.mjs';
import { upsertSource } from '../../reader-engine/src/source.mjs';

const preset = new URL('../../reader-engine/sources/legado.json', import.meta.url);
test('a fresh install gets the saved source list once, including its enabled flags', () => {
  openDb(':memory:');
  try {
    initializeSources(preset);
    assert.equal(get('SELECT COUNT(*) AS n FROM sources').n, 21);
    assert.equal(get('SELECT COUNT(*) AS n FROM sources WHERE enabled=1').n, 2);
    run('DELETE FROM sources');
    initializeSources(preset);
    assert.equal(get('SELECT COUNT(*) AS n FROM sources').n, 0);
  } finally { closeDb(); }
});
test('an upgrade keeps an existing owner-managed source list', () => {
  openDb(':memory:');
  try {
    upsertSource({bookSourceName: 'Test', bookSourceUrl: 'https://example.org'});
    initializeSources(preset);
    assert.equal(get('SELECT COUNT(*) AS n FROM sources').n, 1);
  } finally { closeDb(); }
});
