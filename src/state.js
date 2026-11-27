import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { asBoolean } from './config.js';

export const DEFAULT_STATE_PATH = path.join(os.homedir(), '.openai-tokenusagechecker', 'state.json');

const RESERVED_SCOPES = new Set(['__proto__', 'prototype', 'constructor']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export function utcDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function expandHome(filePath) {
  if (filePath === '~') return os.homedir();
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return filePath;
}

export function resolveStatePath(config = {}, args = {}) {
  const cliPath = args?.['state-file'];
  const configuredPath = config?.notify?.dedupe?.state_path;
  const configured =
    (typeof cliPath === 'string' && cliPath) ||
    (typeof configuredPath === 'string' && configuredPath) ||
    DEFAULT_STATE_PATH;
  return path.resolve(expandHome(configured));
}

export function isDedupeEnabled(config = {}) {
  return asBoolean(config?.notify?.dedupe?.enabled, true);
}

export function scopeForProject(project) {
  if (typeof project !== 'string' || project.length === 0) return 'org';
  if (RESERVED_SCOPES.has(project)) return 'org';
  return project;
}

export function levelsForRows(rows = []) {
  const levels = new Set();
  for (const row of rows) {
    if (row.status === 'WARN') levels.add('warn');
    else if (row.status === 'ALERT' || row.status === 'OVER') levels.add('alert');
  }
  return levels;
}

export function sentToday(state, scope, level, now = new Date()) {
  const sent = state?.sent;
  if (!isPlainObject(sent) || !hasOwn(sent, scope)) return false;
  const bucket = sent[scope];
  if (!isPlainObject(bucket) || !hasOwn(bucket, level)) return false;
  const value = bucket[level];
  if (typeof value !== 'string') return false;
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime())) return false;
  return utcDateKey(timestamp) === utcDateKey(now);
}

/**
 * Decide which notification levels should be sent for the current run.
 * A level is sent at most once per UTC day. An alert supersedes warn, so a
 * warning is not sent after an alert has already been sent that day.
 */
export function decideNotification(rows, state, scope, now = new Date()) {
  const present = levelsForRows(rows);
  const alertSent = sentToday(state, scope, 'alert', now);
  const warnSent = sentToday(state, scope, 'warn', now);
  const levels = [];

  if (present.has('alert') && !alertSent) {
    levels.push('alert');
    if (present.has('warn') && !warnSent) levels.push('warn');
  } else if (present.has('warn') && !warnSent && !alertSent) {
    levels.push('warn');
  }

  return { send: levels.length > 0, levels };
}

export function markSent(state, scope, levels, now = new Date()) {
  if (!state || typeof state !== 'object') state = {};
  if (!isPlainObject(state.sent) || Object.getPrototypeOf(state.sent) !== null) {
    state.sent = Object.assign(Object.create(null), isPlainObject(state.sent) ? state.sent : {});
  }
  if (!hasOwn(state.sent, scope) || !isPlainObject(state.sent[scope]) || Object.getPrototypeOf(state.sent[scope]) !== null) {
    state.sent[scope] = Object.assign(
      Object.create(null),
      isPlainObject(state.sent[scope]) ? state.sent[scope] : {}
    );
  }
  const timestamp = now.toISOString();
  for (const level of levels) state.sent[scope][level] = timestamp;
  return state;
}

export async function loadState(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (
      !isPlainObject(parsed) ||
      !isPlainObject(parsed.sent) ||
      Array.isArray(parsed.sent)
    ) {
      console.error(`Warning: invalid notification state in ${filePath}; starting fresh`);
      return { version: 1, sent: Object.create(null) };
    }
    return { version: 1, sent: Object.assign(Object.create(null), parsed.sent) };
  } catch (err) {
    if (err?.code === 'ENOENT') return { version: 1, sent: Object.create(null) };
    if (err instanceof SyntaxError) {
      console.error(`Warning: invalid JSON in notification state ${filePath}; starting fresh`);
    } else {
      console.error(`Warning: failed to read notification state ${filePath}: ${err.message ?? err}`);
    }
    return { version: 1, sent: Object.create(null) };
  }
}

export async function saveState(filePath, state) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const resolvedDir = path.resolve(dir);
  const filesystemRoot = path.parse(resolvedDir).root;
  if (resolvedDir !== filesystemRoot && resolvedDir !== process.cwd()) {
    try {
      await fs.chmod(dir, 0o700);
    } catch {
      // Best effort: some filesystems do not support chmod.
    }
  }

  const suffix = crypto.randomBytes(6).toString('hex');
  const tmpPath = `${filePath}.${suffix}.tmp`;
  try {
    await fs.writeFile(tmpPath, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    try { await fs.unlink(tmpPath); } catch { /* ignore cleanup errors */ }
    throw err;
  }

  try {
    await fs.chmod(filePath, 0o600);
  } catch {
    // Best effort: the state was written successfully even if chmod is unsupported.
  }
}
