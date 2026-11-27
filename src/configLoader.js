import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function loadConfigFile(filePath, options = {}) {
  if (!filePath) return {};
  const p = path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
  const required = typeof options === 'boolean' ? options : Boolean(options?.required);

  let raw;
  try {
    raw = fs.readFileSync(p, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') {
      if (required) throw new Error(`Config file not found: ${p}`);
      return {};
    }
    throw new Error(`Failed to read config ${p}: ${err.message ?? err}`);
  }

  try {
    let parsed;
    if (path.extname(p).toLowerCase() === '.json') {
      parsed = JSON.parse(raw);
    } else {
      parsed = yaml.load(raw);
    }
    if (parsed === undefined) return {};
    if (!isPlainObject(parsed)) {
      throw new Error('expected a mapping/object at the document root');
    }
    return parsed;
  } catch (err) {
    throw new Error(`Failed to parse config ${p}: ${err.message ?? err}`);
  }
}

export function mergeConfig(base, overrides) {
  return { ...base, ...overrides };
}
