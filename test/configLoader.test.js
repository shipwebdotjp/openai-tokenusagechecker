import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { loadConfigFile } from '../src/configLoader.js';

describe('loadConfigFile', () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tokenusage-config-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('returns an empty object for an implicitly missing default config', () => {
    expect(loadConfigFile(path.join(tmpDir, 'missing.yml'))).toEqual({});
  });

  it('throws when an explicitly required config path does not exist', () => {
    const missing = path.join(tmpDir, 'missing.yml');
    expect(() => loadConfigFile(missing, { required: true })).toThrow(`Config file not found: ${missing}`);
  });

  it('keeps the old two-argument boolean call working', () => {
    const missing = path.join(tmpDir, 'missing.yml');
    expect(() => loadConfigFile(missing, true)).toThrow(`Config file not found: ${missing}`);
  });

  it('parses YAML config files', async () => {
    const file = path.join(tmpDir, 'config.yml');
    await fs.writeFile(file, 'tier: 2\nproject: p\n', 'utf8');
    expect(loadConfigFile(file)).toEqual({ tier: 2, project: 'p' });
  });

  it('parses .json files case-insensitively', async () => {
    const file = path.join(tmpDir, 'config.JSON');
    await fs.writeFile(file, JSON.stringify({ tier: 3 }), 'utf8');
    expect(loadConfigFile(file)).toEqual({ tier: 3 });
  });

  it('rejects non-object YAML documents', async () => {
    const listFile = path.join(tmpDir, 'list.yml');
    await fs.writeFile(listFile, '- one\n- two\n', 'utf8');
    expect(() => loadConfigFile(listFile)).toThrow(/expected a mapping\/object/);

    const scalarFile = path.join(tmpDir, 'scalar.yml');
    await fs.writeFile(scalarFile, 'just-a-string\n', 'utf8');
    expect(() => loadConfigFile(scalarFile)).toThrow(/expected a mapping\/object/);

    const nullFile = path.join(tmpDir, 'null.yml');
    await fs.writeFile(nullFile, 'null\n', 'utf8');
    expect(() => loadConfigFile(nullFile)).toThrow(/expected a mapping\/object/);
  });

  it('rejects JSON arrays', async () => {
    const file = path.join(tmpDir, 'config.json');
    await fs.writeFile(file, '[1, 2, 3]', 'utf8');
    expect(() => loadConfigFile(file)).toThrow(/expected a mapping\/object/);
  });

  it('includes the resolved path in parse errors', async () => {
    const file = path.join(tmpDir, 'bad.json');
    await fs.writeFile(file, '{not json', 'utf8');
    expect(() => loadConfigFile(file)).toThrow(file);
  });
});
