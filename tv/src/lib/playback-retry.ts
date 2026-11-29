import type { LoadPolicy } from 'hls.js';

// Let the player try another source immediately when the upstream is unavailable.
export function skipUnavailableSource(policy: LoadPolicy): LoadPolicy {
  const retry = policy.default.errorRetry;
  if (!retry) return policy;
  return {
    default: {
      ...policy.default,
      errorRetry: {
        ...retry,
        shouldRetry(config, count, timeout, response, fallback) {
          if (response?.code === 503) return false;
          return retry.shouldRetry?.(config, count, timeout, response, fallback) ?? fallback;
        },
      },
    },
  };
}
