import type { LoadPolicy, LoaderResponse } from 'hls.js';
import { skipUnavailableSource } from './playback-retry';

test('503 bypasses HTTP retries without changing other retry decisions or the shared policy', () => {
  const original = { default: { maxTimeToFirstByteMs:1000, maxLoadTimeMs:3000, timeoutRetry:null,
    errorRetry:{maxNumRetry:2, retryDelayMs:100, maxRetryDelayMs:600} } } satisfies LoadPolicy;
  const policy = skipUnavailableSource(original);
  const retry = (code: number, fallback: boolean) => policy.default.errorRetry!.shouldRetry!(null, 0, false, {code} as LoaderResponse, fallback);
  expect(retry(503, true)).toBe(false);
  expect(retry(500, true)).toBe(true);
  expect(retry(404, false)).toBe(false);
  expect(original.default.errorRetry).not.toHaveProperty('shouldRetry');
});
