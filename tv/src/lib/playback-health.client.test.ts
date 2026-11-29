import { firstPlayable } from './playback-health.client';

test('a validated fourth candidate can win while two earlier connections are pending', async () => {
  const started: string[] = [];
  const cancelled: string[] = [];
  const winner = await firstPlayable(['slow', 'offline', 'slow2', 'fast', 'unused'], (name, signal) => {
    started.push(name);
    if (name === 'offline') return Promise.reject(new Error('503'));
    if (name === 'fast') return Promise.resolve(true);
    return new Promise(resolve => signal.addEventListener('abort', () => {
      cancelled.push(name);
      resolve(false);
    }));
  });
  expect(winner).toBe('fast');
  expect(started).toEqual(['slow', 'offline', 'slow2', 'fast']);
  expect(cancelled).toEqual(['slow', 'slow2']);
});

test('cancelling a page ends the race without starting the queued probes', async () => {
  const controller = new AbortController();
  const probe = jest.fn(() => new Promise<boolean>(() => {}));
  const result = firstPlayable([1, 2, 3, 4], probe, controller.signal);
  controller.abort();
  await expect(result).resolves.toBeUndefined();
  expect(probe).toHaveBeenCalledTimes(3);
  await expect(firstPlayable([5], probe, controller.signal)).resolves.toBeUndefined();
  expect(probe).toHaveBeenCalledTimes(3);
});

test('empty lists and all misses return without a winner', async () => {
  for (const candidates of [[], [1, 2, 3, 4]]) {
    await expect(firstPlayable(candidates, async () => false)).resolves.toBeUndefined();
  }
});
