import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('node-fetch', () => ({ default: vi.fn() }));

import fetch from 'node-fetch';
import { fetchUsageByModelUTC } from '../src/usageClient.js';

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => payload,
  };
}

describe('fetchUsageByModelUTC', () => {
  beforeEach(() => {
    fetch.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('aggregates token values per model', async () => {
    fetch.mockResolvedValue(jsonResponse({
      data: [
        {
          results: [
            { model: 'gpt-5-mini-2025-08-07', input_tokens: 10, output_tokens: 20, total_tokens: 30 },
            { model: 'gpt-5-mini-2025-08-07', input_tokens: 1, output_tokens: 2, total_tokens: 3 },
          ],
        },
      ],
    }));

    const byModel = await fetchUsageByModelUTC({ startTimeSec: 1, endTimeSec: 2, apiKey: 'key' });
    expect(byModel.get('gpt-5-mini-2025-08-07')).toEqual({ input: 11, output: 22, total: 33 });
  });

  it('skips rows with non-finite token values and warns once naming the model', async () => {
    fetch.mockResolvedValue(jsonResponse({
      data: [
        {
          results: [
            { model: 'gpt-5-mini-2025-08-07', input_tokens: 10, output_tokens: 20, total_tokens: 30 },
            { model: 'gpt-5-2025-08-07', input_tokens: 'not-a-number', output_tokens: 1, total_tokens: 2 },
          ],
        },
      ],
    }));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const byModel = await fetchUsageByModelUTC({ startTimeSec: 1, endTimeSec: 2, apiKey: 'key' });

    expect(byModel.has('gpt-5-mini-2025-08-07')).toBe(true);
    expect(byModel.has('gpt-5-2025-08-07')).toBe(false);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(errSpy.mock.calls[0][0]).toContain('gpt-5-2025-08-07');
  });

  it('rejects responses whose content-length is above 5 MB', async () => {
    fetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => String(6 * 1024 * 1024) },
      json: async () => ({ data: [] }),
    });

    await expect(fetchUsageByModelUTC({ startTimeSec: 1, endTimeSec: 2, apiKey: 'key' }))
      .rejects.toThrow(/too large/);
  });

  it('collapses and truncates error response bodies', async () => {
    fetch.mockResolvedValue({
      ok: false,
      status: 500,
      headers: { get: () => null },
      text: async () => `  server\n\n error ${'x'.repeat(400)}  `,
    });

    let message = '';
    try {
      await fetchUsageByModelUTC({ startTimeSec: 1, endTimeSec: 2, apiKey: 'key' });
    } catch (err) {
      message = err.message;
    }
    expect(message).toContain('Usage API error: 500 server error');
    expect(message.length).toBeLessThan(350);
  });

  it('aborts a hung request after the injected timeout', async () => {
    vi.useFakeTimers();
    fetch.mockImplementation((url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    }));

    const promise = fetchUsageByModelUTC({ startTimeSec: 1, endTimeSec: 2, apiKey: 'key', timeoutMs: 50 });
    const assertion = expect(promise).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(50);
    await assertion;
  });
});
