#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { GROUP_1M, GROUP_10M, asBoolean, getCapsByTier } from './config.js';
import { fetchUsageByModelUTC } from './usageClient.js';
import { aggregateByGroup } from './aggregate.js';
import { evaluateStatus } from './evaluate.js';
import { sendEmail } from './notify.js';
import {
  decideNotification,
  isDedupeEnabled,
  loadState,
  markSent,
  resolveStatePath,
  saveState,
  scopeForProject,
} from './state.js';
import { loadConfigFile, mergeConfig } from './configLoader.js';
import Table from 'cli-table3';

const LONG_VALUE_FLAGS = new Set([
  'project',
  'tier',
  'warn',
  'alert',
  'email',
  'config',
  'admin-key',
  'state-file',
  'output-format',
]);
const LONG_BOOLEAN_FLAGS = new Set(['quiet', 'normal', 'verbose', 'help', 'version']);
const NUMERIC_FLAGS = new Set(['tier', 'warn', 'alert']);
const SHORT_FLAGS = new Map([
  ['o', 'o'],
  ['q', 'quiet'],
  ['h', 'help'],
  ['v', 'version'],
]);
const NEGATIVE_NUMBER = /^-\d+(?:\.\d+)?$/;

const USAGE = `Usage: openai-tokenusagechecker [options]

Options:
  --project <project_id>   Project ID to monitor (default: whole organization)
  --config <path>          Configuration file path (default: ./config.yml)
  --admin-key <key>        Admin key (prefer OPENAI_ADMIN_KEY or a 0600 config file)
  --email <addr>           Notification email recipient
  --state-file <path>      Notification dedupe state file
  --tier <n>               Tier (integer >= 1)
  --warn <percent>         Warning threshold (default 80)
  --alert <percent>        Alert threshold (default 95)
  --output-format <fmt>    oneline, table, or debug
  -o <fmt>                 Short form of --output-format
  --quiet                  Compact one-line output
  --normal                 Table output
  --verbose                Debug output
  -q                       Short form of --quiet
  --version, -v            Show version
  --help, -h               Show this help
`;

function readVersion() {
  try {
    const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url));
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
    this.exitCode = 1;
  }
}

function fail(message) {
  throw new UsageError(message);
}

function missingValue(key) {
  return new UsageError(`Option --${key} requires a value`);
}

function parseArgs(argv = process.argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];

    if (token.startsWith('--')) {
      const body = token.slice(2);
      if (!body) throw new UsageError('Unknown option: --');
      const eq = body.indexOf('=');
      const key = eq === -1 ? body : body.slice(0, eq);
      const inlineValue = eq === -1 ? undefined : body.slice(eq + 1);

      if (LONG_VALUE_FLAGS.has(key)) {
        let value;
        if (inlineValue !== undefined) {
          if (inlineValue === '') throw missingValue(key);
          value = inlineValue;
        } else {
          const next = argv[i + 1];
          const takesNext =
            next !== undefined &&
            (!next.startsWith('-') || (NUMERIC_FLAGS.has(key) && NEGATIVE_NUMBER.test(next)));
          if (!takesNext) throw missingValue(key);
          value = next;
          i++;
        }
        args[key] = value;
        continue;
      }

      if (LONG_BOOLEAN_FLAGS.has(key)) {
        if (inlineValue !== undefined) {
          throw new UsageError(`Option --${key} does not take a value`);
        }
        args[key] = true;
        continue;
      }

      throw new UsageError(`Unknown option: --${key}`);
    }

    if (token.startsWith('-')) {
      const key = token.slice(1);
      if (!SHORT_FLAGS.has(key)) {
        throw new UsageError(`Unknown option: ${token}`);
      }
      const mapped = SHORT_FLAGS.get(key);
      if (mapped === 'o') {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('-')) {
          throw new UsageError('Option -o requires a value');
        }
        args.o = next;
        i++;
      } else {
        args[mapped] = true;
      }
      continue;
    }
  }
  return args;
}

function fmt(n) { return n.toLocaleString('en-US'); }
function fmtKMG(n) { return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n); }

function printTable(rows) {
    const table = new Table({
      head: ['Group', 'Input', 'Output', 'Total', 'Cap', 'Usage%', 'Status'],
      colAligns: ['left', 'right', 'right', 'right', 'right', 'right', 'left']
    });
  
    for (const r of rows) {
      table.push([
        r.group,
        fmtKMG(r.input ?? 0),
        fmtKMG(r.output ?? 0),
        fmtKMG(r.total ?? 0),
        fmtKMG(r.cap ?? 0),
        r.usagePct,
        r.status
      ]);
    }
  
    console.log(table.toString());
  }

function printOneLine(rows) {
  const status = rows.map(r=>{ return r.group + ': ' + fmtKMG(r.total) + '(' + r.usagePct + ')' + '[' + r.status + ']'; }).join(',');
  console.log(status);
}

function normalizeRecipients(value) {
  if (value === undefined || value === null) return [];
  const items = Array.isArray(value) ? value : [value];
  const recipients = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (trimmed) recipients.push(trimmed);
    }
  }
  return recipients;
}

async function main() {
  let args;
  try {
    args = parseArgs();
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(err.message);
      process.exit(1);
      return;
    }
    throw err;
  }

  if (args.version) {
    console.log(readVersion());
    process.exit(0);
    return;
  }

  if (args.help) {
    console.log(USAGE);
    process.exit(0);
    return;
  }

  try {
    const configPath = args.config || process.env.CONFIG_PATH || './config.yml';
    const configRequired = Boolean(args.config || process.env.CONFIG_PATH);
    let fileConf;
    try {
      fileConf = loadConfigFile(configPath, { required: configRequired });
    } catch (err) {
      fail(err.message ?? String(err));
    }
    const merged = mergeConfig(fileConf, args);

    const project = merged.project;
    if (project !== undefined && (typeof project !== 'string' || project.trim() === '')) {
      fail(`Invalid project: ${JSON.stringify(project)}. project must be a non-empty string.`);
    }

    const tier = Number(merged.tier ?? 1);
    if (!Number.isInteger(tier) || tier < 1) {
      fail(`Invalid tier: ${JSON.stringify(merged.tier)}. tier must be an integer >= 1.`);
    }

    const warn = Number(merged.warn ?? merged.thresholds?.warn ?? 80);
    const alert = Number(merged.alert ?? merged.thresholds?.alert ?? 95);
    if (!Number.isFinite(warn) || warn < 0 || warn > 100) {
      fail(`Invalid warn threshold: ${JSON.stringify(merged.warn ?? merged.thresholds?.warn)}. Must be a number between 0 and 100.`);
    }
    if (!Number.isFinite(alert) || alert < 0 || alert > 100) {
      fail(`Invalid alert threshold: ${JSON.stringify(merged.alert ?? merged.thresholds?.alert)}. Must be a number between 0 and 100.`);
    }
    if (warn > alert) {
      fail(`Invalid thresholds: warn (${warn}) must be <= alert (${alert}).`);
    }

    const argApiKey = typeof args['admin-key'] === 'string' ? args['admin-key'] : undefined;
    const apiKey = process.env.OPENAI_ADMIN_KEY || merged.admin_key || argApiKey;
    if (argApiKey) {
      console.error(
        'Warning: --admin-key exposes the key to other local processes (ps), shell history, and CI logs; ' +
        'prefer OPENAI_ADMIN_KEY or a config file with mode 0600.'
      );
    }
    if (!apiKey) fail('Missing admin_key');

    // Determine output format. Priority:
    // 1) CLI --output-format or -o
    // 2) config.yml output.format
    // 3) legacy config.display.level
    // 4) legacy CLI flags --quiet/--normal/--verbose
    const rawFormat =
      args['output-format'] ||
      args.o ||
      merged.output?.format ||
      merged.display?.level ||
      (args.quiet ? 'oneline' : args.verbose ? 'debug' : args.normal ? 'table' : undefined);
    const outputFormat = (rawFormat || 'table').toString();

    const allowedFormats = new Set(['oneline', 'table', 'debug']);
    if (!allowedFormats.has(outputFormat)) {
      fail(`Invalid output format: ${outputFormat}. Allowed: oneline, table, debug`);
    }

    let recipients = normalizeRecipients(merged.email);
    if (recipients.length === 0) {
      recipients = normalizeRecipients(merged.notify?.email?.to);
    }

    const smtpConfig = merged.notify?.email?.smtp || {};
    const secure = asBoolean(smtpConfig.secure, false);
    let port;
    if (smtpConfig.port === undefined || smtpConfig.port === null || smtpConfig.port === '') {
      port = secure ? 465 : 587;
    } else {
      port = Number(smtpConfig.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        fail(`Invalid SMTP port: ${JSON.stringify(smtpConfig.port)}. port must be an integer between 1 and 65535.`);
      }
    }
    const authUser = smtpConfig.auth?.user;
    const authPass = smtpConfig.auth?.pass;
    const smtp = {
      host: typeof smtpConfig.host === 'string' && smtpConfig.host ? smtpConfig.host : 'localhost',
      port,
      secure,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 20_000,
    };
    if (
      typeof authUser === 'string' && authUser.trim() !== '' &&
      typeof authPass === 'string' && authPass.trim() !== ''
    ) {
      smtp.auth = { user: authUser, pass: authPass };
    }
    const configuredFrom = merged.notify?.email?.from;
    const from =
      (typeof configuredFrom === 'string' && configuredFrom.trim() !== '' ? configuredFrom : undefined) ||
      smtp.auth?.user ||
      recipients[0];

    const now = new Date();
    const start = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000);
    let end = Math.floor(now.getTime() / 1000);
    if (end <= start) end = start + 1;

    const caps = getCapsByTier(tier);

    const byModel = await fetchUsageByModelUTC({ project, startTimeSec: start, endTimeSec: end, apiKey });
    const groups = aggregateByGroup(byModel);
    const { rows, exitCode } = evaluateStatus(groups, caps, { warn, alert });
    if (outputFormat === 'table' || outputFormat === 'debug') {
      printTable(rows);
    } else if (outputFormat === 'oneline') {
      printOneLine(rows);
    }

    if (outputFormat === 'debug') {
      // emit verbose debug info to stderr
      console.error('DEBUG rows:', JSON.stringify(rows, null, 2));
    }

    if (exitCode > 0 && recipients.length === 0 && (merged.email !== undefined || merged.notify?.email !== undefined)) {
      console.error('Warning: notification email configured but no valid recipient; skipping email.');
    }

    if (exitCode > 0 && recipients.length > 0) {
      const dedupeEnabled = isDedupeEnabled(merged);
      const scope = scopeForProject(project);
      let statePath;
      let state;
      let shouldSend = true;
      let levelsToMark = [];

      if (dedupeEnabled) {
        statePath = resolveStatePath(merged, args);
        state = await loadState(statePath);
        const decision = decideNotification(rows, state, scope, now);
        shouldSend = decision.send;
        levelsToMark = decision.levels;
      }

      if (shouldSend) {
        const subject = `[Token Usage] status=${rows.map(r=>r.status).join(',')}`;
        const text = rows.map(r => `${r.group}: ${r.total}/${r.cap} (${r.usagePct}) status=${r.status}`).join('\n');
        await sendEmail({ smtp, to: recipients, subject, text, from });

        if (dedupeEnabled && levelsToMark.length > 0) {
          markSent(state, scope, levelsToMark, now);
          try {
            await saveState(statePath, state);
          } catch (err) {
            console.error(`Warning: failed to save notification state ${statePath}: ${err.message ?? err}`);
          }
        }
      }
    }

    process.exit(exitCode);
    return;
  } catch (err) {
    if (err instanceof UsageError || err?.exitCode === 1) {
      console.error(err.message ?? err);
      process.exit(1);
      return;
    }
    console.error('Error:', err.message ?? err);
    process.exit(2);
    return;
  }
}

function isEntryPoint() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const modulePath = fileURLToPath(import.meta.url);
    const entryPath = path.resolve(entry);
    const moduleReal = fs.existsSync(modulePath) ? fs.realpathSync(modulePath) : modulePath;
    const entryReal = fs.existsSync(entryPath) ? fs.realpathSync(entryPath) : entryPath;
    const samePath = process.platform === 'win32'
      ? moduleReal.toLowerCase() === entryReal.toLowerCase()
      : moduleReal === entryReal;
    if (samePath) return true;
    return pathToFileURL(entryReal).href === pathToFileURL(moduleReal).href;
  } catch {
    return false;
  }
}

export { parseArgs, readVersion, fmt, printTable, printOneLine, main };

if (isEntryPoint()) {
  main().catch(err => {
    console.error('Error:', err.message ?? err);
    process.exit(2);
  });
}
