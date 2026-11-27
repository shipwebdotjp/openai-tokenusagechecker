import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  DEFAULT_STATE_PATH,
  decideNotification,
  expandHome,
  isDedupeEnabled,
  levelsForRows,
  loadState,
  markSent,
  resolveStatePath,
  saveState,
  scopeForProject,
  sentToday,
  utcDateKey,
} from '../src/state.js';

const NOW = new Date('2026-11-26T12:00:00.000Z');

describe('state utilities', () => {
  it('utcDateKey uses the UTC date', () => {
    expect(utcDateKey(new Date('2026-11-26T23:59:59.000Z'))).toBe('2026-11-26');
    expect(utcDateKey(new Date('2026-11-27T00:00:00.000Z'))).toBe('2026-11-27');
  });

  it('levelsForRows maps WARN to warn and ALERT/OVER to alert', () => {
    const levels = levelsForRows([{ status: 'OK' }, { status: 'WARN' }, { status: 'ALERT' }, { status: 'OVER' }]);
    expect([...levels].sort()).toEqual(['alert', 'warn']);
  });

  it('scopeForProject falls back to org', () => {
    expect(scopeForProject('proj_123')).toBe('proj_123');
    expect(scopeForProject(undefined)).toBe('org');
    expect(scopeForProject('')).toBe('org');
  });

  it('scopeForProject maps reserved prototype names to org', () => {
    expect(scopeForProject('__proto__')).toBe('org');
    expect(scopeForProject('prototype')).toBe('org');
    expect(scopeForProject('constructor')).toBe('org');
  });

  it('isDedupeEnabled defaults to true and can be disabled', () => {
    expect(isDedupeEnabled({})).toBe(true);
    expect(isDedupeEnabled({ notify: { dedupe: { enabled: false } } })).toBe(false);
    expect(isDedupeEnabled({ notify: { dedupe: { enabled: 'false' } } })).toBe(false);
    expect(isDedupeEnabled({ notify: { dedupe: { enabled: '0' } } })).toBe(false);
    expect(isDedupeEnabled({ notify: { dedupe: { enabled: 'true' } } })).toBe(true);
  });

  it('expandHome expands a leading tilde', () => {
    expect(expandHome('~')).toBe(os.homedir());
    expect(expandHome('~/foo/state.json')).toBe(path.join(os.homedir(), 'foo/state.json'));
    expect(expandHome('/abs/state.json')).toBe('/abs/state.json');
  });

  it('resolveStatePath prioritizes CLI, then config, then the default', () => {
    expect(resolveStatePath({}, { 'state-file': '~/cli.json' })).toBe(path.join(os.homedir(), 'cli.json'));
    expect(resolveStatePath({ notify: { dedupe: { state_path: '/cfg/state.json' } } }, {})).toBe('/cfg/state.json');
    expect(resolveStatePath({}, {})).toBe(DEFAULT_STATE_PATH);
  });

  it('sentToday compares only the UTC date part', () => {
    const state = { sent: { p: { warn: '2026-11-26T00:00:00.000Z' } } };
    expect(sentToday(state, 'p', 'warn', NOW)).toBe(true);
    expect(sentToday(state, 'p', 'warn', new Date('2026-11-27T00:00:00.000Z'))).toBe(false);
    expect(sentToday(state, 'p', 'alert', NOW)).toBe(false);
    expect(sentToday(state, 'other', 'warn', NOW)).toBe(false);
  });

  it('sentToday ignores garbage timestamps and inherited properties', () => {
    expect(sentToday({ sent: { p: { warn: 'not-a-date' } } }, 'p', 'warn', NOW)).toBe(false);
    expect(sentToday({ sent: { p: { warn: 12345 } } }, 'p', 'warn', NOW)).toBe(false);
    expect(sentToday({ sent: {} }, 'toString', 'warn', NOW)).toBe(false);
  });
});

describe('decideNotification', () => {
  it('sends warn the first time', () => {
    expect(decideNotification([{ status: 'WARN' }], { sent: {} }, 'p', NOW)).toEqual({
      send: true,
      levels: ['warn'],
    });
  });

  it('does not send warn again on the same UTC day', () => {
    const state = { sent: { p: { warn: '2026-11-26T09:00:00.000Z' } } };
    expect(decideNotification([{ status: 'WARN' }], state, 'p', NOW)).toEqual({
      send: false,
      levels: [],
    });
  });

  it('sends alert after warn was already sent', () => {
    const state = { sent: { p: { warn: '2026-11-26T09:00:00.000Z' } } };
    expect(decideNotification([{ status: 'WARN' }, { status: 'ALERT' }], state, 'p', NOW)).toEqual({
      send: true,
      levels: ['alert'],
    });
  });

  it('sends one notification for warn and alert together and marks both', () => {
    expect(decideNotification([{ status: 'WARN' }, { status: 'OVER' }], { sent: {} }, 'p', NOW)).toEqual({
      send: true,
      levels: ['alert', 'warn'],
    });
  });

  it('does not send warn after alert was already sent', () => {
    const state = { sent: { p: { alert: '2026-11-26T09:00:00.000Z' } } };
    expect(decideNotification([{ status: 'WARN' }], state, 'p', NOW)).toEqual({
      send: false,
      levels: [],
    });
  });

  it('sends again on the next UTC day', () => {
    const state = { sent: { p: { warn: '2026-11-25T23:59:59.000Z', alert: '2026-11-25T23:59:59.000Z' } } };
    expect(decideNotification([{ status: 'WARN' }], state, 'p', NOW)).toEqual({
      send: true,
      levels: ['warn'],
    });
  });

  it('does not send when every row is OK', () => {
    expect(decideNotification([{ status: 'OK' }], { sent: {} }, 'p', NOW)).toEqual({
      send: false,
      levels: [],
    });
  });
});

describe('state persistence', () => {
  let tmpDir;
  let statePath;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tokenusage-state-'));
    statePath = path.join(tmpDir, 'nested', 'state.json');
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('returns an empty state when the file does not exist', async () => {
    await expect(loadState(statePath)).resolves.toEqual({ version: 1, sent: {} });
  });

  it('saves and loads state, creating parent directories', async () => {
    const state = { version: 1, sent: { p: { warn: '2026-11-26T09:00:00.000Z' } } };
    await saveState(statePath, state);
    await expect(loadState(statePath)).resolves.toEqual(state);
  });

  it('markSent records the levels with the current timestamp', () => {
    const state = { version: 1, sent: {} };
    markSent(state, 'p', ['warn', 'alert'], NOW);
    expect(state.sent.p.warn).toBe('2026-11-26T12:00:00.000Z');
    expect(state.sent.p.alert).toBe('2026-11-26T12:00:00.000Z');
  });

  it('starts fresh when the state file contains invalid JSON', async () => {
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    await fs.writeFile(statePath, '{not json', 'utf8');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(loadState(statePath)).resolves.toEqual({ version: 1, sent: {} });
    expect(errSpy).toHaveBeenCalled();
  });

  it('starts fresh when the state file has an unexpected shape', async () => {
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    await fs.writeFile(statePath, JSON.stringify({ sent: 'nope' }), 'utf8');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(loadState(statePath)).resolves.toEqual({ version: 1, sent: {} });
    expect(errSpy).toHaveBeenCalled();
  });

  it('rejects an array in the sent field', async () => {
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    await fs.writeFile(statePath, JSON.stringify({ sent: [] }), 'utf8');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(loadState(statePath)).resolves.toEqual({ version: 1, sent: {} });
    expect(errSpy).toHaveBeenCalled();
  });

  it('markSent cannot pollute Object.prototype via a reserved scope', () => {
    const state = { version: 1, sent: {} };
    markSent(state, '__proto__', ['warn'], NOW);

    expect(Object.prototype.hasOwnProperty.call(state.sent, '__proto__')).toBe(true);
    expect({}.warn).toBeUndefined();
    expect(sentToday(state, '__proto__', 'warn', NOW)).toBe(true);
  });

  it('writes state with mode 0600 using a wx flag and a random suffix', async () => {
    const writeSpy = vi.spyOn(fs, 'writeFile');

    await saveState(statePath, { version: 1, sent: {} });

    expect(writeSpy).toHaveBeenCalledTimes(1);
    const [tmpPath, , options] = writeSpy.mock.calls[0];
    expect(tmpPath.startsWith(`${statePath}.`)).toBe(true);
    expect(tmpPath).toMatch(/\.[0-9a-f]{12}\.tmp$/);
    expect(tmpPath).not.toBe(`${statePath}.${process.pid}.tmp`);
    expect(options).toEqual(expect.objectContaining({ flag: 'wx', mode: 0o600 }));

    const stat = await fs.stat(statePath);
    expect(stat.mode & 0o777).toBe(0o600);
  });

  it('ignores a post-rename chmod failure after the state was written', async () => {
    const chmodSpy = vi.spyOn(fs, 'chmod').mockImplementation(async (target) => {
      if (target === statePath) throw new Error('chmod unsupported');
    });

    await expect(saveState(statePath, { version: 1, sent: {} })).resolves.toBeUndefined();

    expect(chmodSpy).toHaveBeenCalledWith(statePath, 0o600);
    const raw = await fs.readFile(statePath, 'utf8');
    expect(JSON.parse(raw)).toEqual({ version: 1, sent: {} });
    chmodSpy.mockRestore();
  });

  it('never follows a symlink planted at the state path', async () => {
    const outside = path.join(tmpDir, 'outside.json');
    await fs.writeFile(outside, 'original', 'utf8');
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    await fs.symlink(outside, statePath);

    await saveState(statePath, { version: 1, sent: {} });

    expect(await fs.readFile(outside, 'utf8')).toBe('original');
    const stat = await fs.lstat(statePath);
    expect(stat.isSymbolicLink()).toBe(false);
  });
});
