import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

// Mock external modules before importing the module under test
vi.mock('../src/configLoader.js', () => {
  return {
    loadConfigFile: vi.fn(),
    mergeConfig: vi.fn((b, o) => ({ ...b, ...o })),
  };
});
vi.mock('../src/usageClient.js', () => {
  return { fetchUsageByModelUTC: vi.fn() };
});
vi.mock('../src/aggregate.js', () => {
  return { aggregateByGroup: vi.fn() };
});
vi.mock('../src/evaluate.js', () => {
  return { evaluateStatus: vi.fn() };
});
vi.mock('../src/notify.js', () => {
  return { sendEmail: vi.fn() };
});
vi.mock('../src/state.js', () => {
  return {
    DEFAULT_STATE_PATH: '/tmp/tokenusage-state.json',
    decideNotification: vi.fn(),
    isDedupeEnabled: vi.fn(),
    loadState: vi.fn(),
    markSent: vi.fn(),
    resolveStatePath: vi.fn(),
    saveState: vi.fn(),
    scopeForProject: vi.fn(),
  };
});

// Import after mocks
import { parseArgs, readVersion, fmt, printTable, main } from '../src/index.js';
import { loadConfigFile, mergeConfig } from '../src/configLoader.js';
import { fetchUsageByModelUTC } from '../src/usageClient.js';
import { aggregateByGroup } from '../src/aggregate.js';
import { evaluateStatus } from '../src/evaluate.js';
import { sendEmail } from '../src/notify.js';
import {
  decideNotification,
  isDedupeEnabled,
  loadState,
  markSent,
  resolveStatePath,
  saveState,
  scopeForProject,
} from '../src/state.js';

describe('index utilities', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('parseArgs parses flags and values', () => {
    const originalArgv = process.argv;
    process.argv = ['node', 'script', '--project', 'myproj', '--quiet', '--tier', '123'];
    const res = parseArgs();
    expect(res.project).toBe('myproj');
    expect(res.quiet).toBe(true);
    expect(res.tier).toBe('123');
    process.argv = originalArgv;
  });

  it('parseArgs supports --key=value and splits on the first equals only', () => {
    const originalArgv = process.argv;
    process.argv = ['node', 'script', '--project=proj_x', '--admin-key=a=b'];
    const res = parseArgs();
    expect(res.project).toBe('proj_x');
    expect(res['admin-key']).toBe('a=b');
    process.argv = originalArgv;
  });

  it('parseArgs accepts negative numeric values for numeric flags', () => {
    const originalArgv = process.argv;
    process.argv = ['node', 'script', '--tier', '-1'];
    const res = parseArgs();
    expect(res.tier).toBe('-1');
    process.argv = originalArgv;
  });

  it('parseArgs rejects a required flag with no value', () => {
    const originalArgv = process.argv;
    process.argv = ['node', 'script', '--project'];
    expect(() => parseArgs()).toThrow(/requires a value/);
    process.argv = originalArgv;
  });

  it('parseArgs rejects unknown flags', () => {
    const originalArgv = process.argv;
    process.argv = ['node', 'script', '--tierr', '1'];
    expect(() => parseArgs()).toThrow(/Unknown option/);
    process.argv = originalArgv;
  });

  it('parseArgs supports short flags like -o, -q, and -h', () => {
    const originalArgv = process.argv;
    process.argv = ['node', 'script', '-o', 'oneline', '-q'];
    const res = parseArgs();
    expect(res.o).toBe('oneline'); // short flag value
    expect(res.quiet).toBe(true); // -q maps to quiet
    process.argv = originalArgv;
  });

  it('parseArgs maps -h to help', () => {
    const originalArgv = process.argv;
    process.argv = ['node', 'script', '-h'];
    const res = parseArgs();
    expect(res.help).toBe(true);
    process.argv = originalArgv;
  });

  it('parseArgs maps --version and -v to version', () => {
    const originalArgv = process.argv;
    process.argv = ['node', 'script', '--version'];
    expect(parseArgs().version).toBe(true);
    process.argv = ['node', 'script', '-v'];
    expect(parseArgs().version).toBe(true);
    process.argv = originalArgv;
  });

  it('readVersion returns the package version', () => {
    expect(readVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('fmt formats numbers with commas', () => {
    expect(fmt(1234567)).toBe('1,234,567');
  });

  it('printTable logs a table containing headers and formatted numbers', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const rows = [{ group: 'g', input: 1000, output: 2000, total: 3000, cap: 10000, usagePct: '30.0%', status: 'OK' }];
    printTable(rows);
    expect(spy).toHaveBeenCalled();
    const output = String(spy.mock.calls[0][0]);
    expect(output).toContain('Group');
    expect(output).toContain('3K'); // formatted total
    spy.mockRestore();
  });
});

describe('main flow', () => {
  const origArgv = process.argv.slice();
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    // Default safe stubs
    loadConfigFile.mockReturnValue({});
    mergeConfig.mockImplementation((b, o) => ({ ...b, ...o }));
    isDedupeEnabled.mockReturnValue(true);
    resolveStatePath.mockReturnValue('/tmp/tokenusage-state.json');
    scopeForProject.mockImplementation((p) => p || 'org');
    loadState.mockResolvedValue({ version: 1, sent: {} });
    decideNotification.mockReturnValue({ send: true, levels: ['alert'] });
    markSent.mockReturnValue(undefined);
    saveState.mockResolvedValue(undefined);
    sendEmail.mockResolvedValue(undefined);
    process.argv = ['node', 'script'];
    process.env = { ...origEnv };
  });

  afterEach(() => {
    process.argv = origArgv.slice();
    process.env = { ...origEnv };
  });

  it('--version prints the version and exits without loading config', async () => {
    process.argv = ['node', 'script', '--version'];
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await main();

    expect(logSpy).toHaveBeenCalledWith(readVersion());
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(loadConfigFile).not.toHaveBeenCalled();

    exitSpy.mockRestore();
    logSpy.mockRestore();
  });

  it('successful run exits with 0 and does not send email', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 1, admin_key: 'key' });
    fetchUsageByModelUTC.mockResolvedValue(new Map([['gpt-5-2025-08-07', { input: 10, output: 20, total: 30 }]]));
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 10, output: 20, total: 30 }, 'group-10M': { input: 0, output: 0, total: 0 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 30, cap: 250000, usagePct: '0.0%', status: 'OK' }], exitCode: 0 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await main();

    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(sendEmail).not.toHaveBeenCalled();

    exitSpy.mockRestore();
    logSpy.mockRestore();
  });

  it('alert run sends email and exits with non-zero', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 1, admin_key: 'key', email: 'a@b' });
    fetchUsageByModelUTC.mockResolvedValue(new Map([['gpt-5-2025-08-07', { input: 999999, output: 0, total: 999999 }]]));
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 999999, output: 0, total: 999999 }, 'group-10M': { input: 0, output: 0, total: 0 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 999999, cap: 250000, usagePct: '400.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(exitSpy).toHaveBeenCalledWith(2);
    expect(sendEmail).toHaveBeenCalled();
    expect(scopeForProject).toHaveBeenCalledWith('p');
    expect(markSent).toHaveBeenCalled();
    expect(saveState).toHaveBeenCalledWith('/tmp/tokenusage-state.json', expect.any(Object));

    exitSpy.mockRestore();
  });

  it('skips email when the status was already sent today', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 1, admin_key: 'key', email: 'a@b' });
    fetchUsageByModelUTC.mockResolvedValue(new Map([['gpt-5-2025-08-07', { input: 999999, output: 0, total: 999999 }]]));
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 999999, output: 0, total: 999999 }, 'group-10M': { input: 0, output: 0, total: 0 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 999999, cap: 250000, usagePct: '400.0%', status: 'OVER' }], exitCode: 2 });
    decideNotification.mockReturnValue({ send: false, levels: [] });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(sendEmail).not.toHaveBeenCalled();
    expect(saveState).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(2);

    exitSpy.mockRestore();
  });

  it('sends every run when dedupe is disabled', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 1, admin_key: 'key', email: 'a@b', notify: { dedupe: { enabled: false } } });
    isDedupeEnabled.mockReturnValue(false);
    fetchUsageByModelUTC.mockResolvedValue(new Map([['gpt-5-2025-08-07', { input: 999999, output: 0, total: 999999 }]]));
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 999999, output: 0, total: 999999 }, 'group-10M': { input: 0, output: 0, total: 0 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 999999, cap: 250000, usagePct: '400.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(decideNotification).not.toHaveBeenCalled();
    expect(sendEmail).toHaveBeenCalled();
    expect(saveState).not.toHaveBeenCalled();

    exitSpy.mockRestore();
  });

  it('does not record state when sending the email fails', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 1, admin_key: 'key', email: 'a@b' });
    fetchUsageByModelUTC.mockResolvedValue(new Map([['gpt-5-2025-08-07', { input: 999999, output: 0, total: 999999 }]]));
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 999999, output: 0, total: 999999 }, 'group-10M': { input: 0, output: 0, total: 0 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 999999, cap: 250000, usagePct: '400.0%', status: 'OVER' }], exitCode: 2 });
    sendEmail.mockRejectedValue(new Error('smtp down'));

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await main();

    expect(markSent).not.toHaveBeenCalled();
    expect(saveState).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(2);

    exitSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('handles fetch error and exits with code 2', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 1, admin_key: 'key' });
    fetchUsageByModelUTC.mockRejectedValue(new Error('boom'));
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await main();

    expect(exitSpy).toHaveBeenCalledWith(2);

    exitSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('invalid --output-format triggers exit 1', async () => {
    mergeConfig.mockReturnValue({ project: 'p', admin_key: 'key' });
    process.argv = ['node', 'script', '--output-format', 'badval'];
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error('EXIT:' + code); });
    try {
      await main();
      throw new Error('main did not exit as expected');
    } catch (err) {
      expect(String(err)).toContain('EXIT:1');
    } finally {
      exitSpy.mockRestore();
    }
  });

  it('legacy --quiet maps to oneline output', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 1, admin_key: 'key' });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OK' }], exitCode: 0 });
    process.argv = ['node', 'script', '--quiet'];
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await main();
    expect(logSpy).toHaveBeenCalled();
    exitSpy.mockRestore();
    logSpy.mockRestore();
  });

  it('debug mode prints JSON to stderr', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 1, admin_key: 'key' });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OK' }], exitCode: 0 });
    process.argv = ['node', 'script', '--output-format', 'debug', '--project', 'p'];
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();
    // debug mode should call console.error at least once for the JSON dump
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
    exitSpy.mockRestore();
  });

  it('uses config.output.format when no CLI arg provided', async () => {
    mergeConfig.mockReturnValue({ project: 'p', admin_key: 'key', output: { format: 'oneline' } });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OK' }], exitCode: 0 });
    process.argv = ['node', 'script'];
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();
    expect(logSpy).toHaveBeenCalled(); // oneline triggers a console.log
    logSpy.mockRestore();
    exitSpy.mockRestore();
  });

  it('runs without project and fetches org totals', async () => {
    mergeConfig.mockReturnValue({ tier: 1, admin_key: 'key' });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 2, total: 3 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 3, cap: 250000, usagePct: '0.0%', status: 'OK' }], exitCode: 0 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await main();

    const fetchArgs = fetchUsageByModelUTC.mock.calls[0][0];
    expect(fetchArgs.project).toBeUndefined();
    expect(exitSpy).toHaveBeenCalledWith(0);

    exitSpy.mockRestore();
    logSpy.mockRestore();
  });

  it('missing apiKey triggers exit 1', async () => {
    // Provide project but no admin_key / env var
    mergeConfig.mockReturnValue({ project: 'p' });
    // Ensure no OPENAI_ADMIN_KEY in env
    delete process.env.OPENAI_ADMIN_KEY;

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error('EXIT:' + code); });
    try {
      await main();
      throw new Error('main did not exit as expected');
    } catch (err) {
      expect(String(err)).toContain('EXIT:1');
    } finally {
      exitSpy.mockRestore();
    }
  });

  it('invalid tier triggers exit 1 before fetching usage', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 'abc', admin_key: 'key' });
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error('EXIT:' + code); });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await main();
      throw new Error('main did not exit as expected');
    } catch (err) {
      expect(String(err)).toContain('EXIT:1');
    } finally {
      expect(fetchUsageByModelUTC).not.toHaveBeenCalled();
      exitSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('non-numeric warn threshold triggers exit 1', async () => {
    mergeConfig.mockReturnValue({ project: 'p', tier: 1, admin_key: 'key', warn: 'not-a-number' });
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error('EXIT:' + code); });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await main();
      throw new Error('main did not exit as expected');
    } catch (err) {
      expect(String(err)).toContain('EXIT:1');
    } finally {
      exitSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('passes a YAML boolean secure: true through to the transport', async () => {
    mergeConfig.mockReturnValue({
      project: 'p',
      tier: 1,
      admin_key: 'key',
      notify: {
        email: {
          to: 'a@b',
          smtp: { host: 'smtp.example.com', port: 587, secure: true, auth: { user: 'u', pass: 'pw' } },
        },
      },
    });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const payload = sendEmail.mock.calls[0][0];
    expect(payload.smtp.secure).toBe(true);
    expect(payload.smtp.port).toBe(587);
    expect(payload.to).toEqual(['a@b']);
    expect(payload.from).toBe('u');
    exitSpy.mockRestore();
  });

  it('accepts notify.email.to as a single string without crashing', async () => {
    mergeConfig.mockReturnValue({
      project: 'p',
      tier: 1,
      admin_key: 'key',
      notify: { email: { to: '  a@b  ', smtp: {} } },
    });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].to).toEqual(['a@b']);
    exitSpy.mockRestore();
  });

  it('normalizes email recipient arrays and drops empty entries', async () => {
    mergeConfig.mockReturnValue({
      project: 'p',
      tier: 1,
      admin_key: 'key',
      notify: { email: { to: [' a@b ', '', 'c@d'], smtp: {} } },
    });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].to).toEqual(['a@b', 'c@d']);
    expect(sendEmail.mock.calls[0][0].from).toBe('a@b');
    exitSpy.mockRestore();
  });

  it('skips email but preserves the ALERT/OVER exit code when no valid recipient exists', async () => {
    mergeConfig.mockReturnValue({
      project: 'p',
      tier: 1,
      admin_key: 'key',
      notify: { email: { to: [], smtp: {} } },
    });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '400.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await main();

    expect(sendEmail).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(2);
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('no valid recipient'));
    exitSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('ignores a non-string email from value and uses the SMTP auth user', async () => {
    mergeConfig.mockReturnValue({
      project: 'p',
      tier: 1,
      admin_key: 'key',
      notify: { email: { to: 'a@b', from: true, smtp: { auth: { user: 'u', pass: 'pw' } } } },
    });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].from).toBe('u');
    exitSpy.mockRestore();
  });

  it('falls back to the first recipient when email from is a non-string number', async () => {
    mergeConfig.mockReturnValue({
      project: 'p',
      tier: 1,
      admin_key: 'key',
      notify: { email: { to: 'a@b', from: 123, smtp: {} } },
    });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].from).toBe('a@b');
    exitSpy.mockRestore();
  });

  it('defaults the SMTP port to 465 when secure is enabled', async () => {
    mergeConfig.mockReturnValue({
      project: 'p',
      tier: 1,
      admin_key: 'key',
      notify: { email: { to: 'a@b', smtp: { secure: true } } },
    });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].smtp.port).toBe(465);
    exitSpy.mockRestore();
  });

  it('omits SMTP auth when user or pass is missing', async () => {
    mergeConfig.mockReturnValue({
      project: 'p',
      tier: 1,
      admin_key: 'key',
      notify: { email: { to: 'a@b', smtp: { auth: { user: 'u' } } } },
    });
    fetchUsageByModelUTC.mockResolvedValue(new Map());
    aggregateByGroup.mockReturnValue({ 'group-1M': { input: 1, output: 1, total: 2 } });
    evaluateStatus.mockReturnValue({ rows: [{ group: 'group-1M', total: 2, cap: 250000, usagePct: '0.0%', status: 'OVER' }], exitCode: 2 });

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {});
    await main();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].smtp.auth).toBeUndefined();
    exitSpy.mockRestore();
  });

  it('invalid SMTP port triggers exit 1', async () => {
    mergeConfig.mockReturnValue({
      project: 'p',
      tier: 1,
      admin_key: 'key',
      notify: { email: { to: 'a@b', smtp: { port: 70000 } } },
    });
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error('EXIT:' + code); });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await main();
      throw new Error('main did not exit as expected');
    } catch (err) {
      expect(String(err)).toContain('EXIT:1');
    } finally {
      exitSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('config load errors exit 1 with a controlled message', async () => {
    loadConfigFile.mockImplementation(() => {
      throw new Error('Config file not found: /missing/config.yml');
    });
    process.argv = ['node', 'script', '--config', '/missing/config.yml'];
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error('EXIT:' + code); });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await main();
      throw new Error('main did not exit as expected');
    } catch (err) {
      expect(String(err)).toContain('EXIT:1');
      expect(errSpy).toHaveBeenCalledWith('Config file not found: /missing/config.yml');
    } finally {
      exitSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
