export const GROUP_1M = 'group-1M';
export const GROUP_10M = 'group-10M';

export const MODEL_GROUP_MAP = new Map([
  ['gpt-6.2-astra', GROUP_1M],
  ['gpt-6.2-sol', GROUP_1M],
  ['gpt-6.1-terra', GROUP_1M],
  ['gpt-6.1-sol', GROUP_1M],
  ['gpt-6-astra', GROUP_1M],
  ['gpt-6-sol', GROUP_1M],
  ['gpt-5.6-sol', GROUP_1M],
  ['gpt-5.5-2026-04-23', GROUP_1M],
  ['gpt-5.4-2026-03-05', GROUP_1M],
  ['gpt-5.2-2025-12-11', GROUP_1M],
  ['gpt-5.1-2025-11-13', GROUP_1M],
  ['gpt-5-2025-08-07', GROUP_1M],
  ['gpt-5.3-codex', GROUP_1M],
  ['gpt-5.2-codex', GROUP_1M],
  ['gpt-5.1-codex', GROUP_1M],
  ['gpt-5-codex', GROUP_1M],
  ['gpt-5.3-chat-latest', GROUP_1M],
  ['gpt-5.2-chat-latest', GROUP_1M],
  ['gpt-5.1-chat-latest', GROUP_1M],
  ['gpt-5-chat-latest', GROUP_1M],
  ['gpt-4.5-preview-2025-02-27', GROUP_1M],
  ['gpt-4.1-2025-04-14', GROUP_1M],
  ['gpt-4o-2024-05-13', GROUP_1M],
  ['gpt-4o-2024-08-06', GROUP_1M],
  ['gpt-4o-2024-11-20', GROUP_1M],
  ['o3-2025-04-16', GROUP_1M],
  ['o1-preview-2024-09-12', GROUP_1M],
  ['o1-2024-12-17', GROUP_1M],

  ['gpt-6-luna', GROUP_10M],
  ['gpt-5.6-terra', GROUP_10M],
  ['gpt-5.6-luna', GROUP_10M],
  ['gpt-5.4-mini-2026-03-17', GROUP_10M],
  ['gpt-5-mini-2025-08-07', GROUP_10M],
  ['gpt-5.4-nano-2026-03-17', GROUP_10M],
  ['gpt-5-nano-2025-08-07', GROUP_10M],
  ['gpt-5.1-codex-mini', GROUP_10M],
  ['gpt-4.1-mini-2025-04-14', GROUP_10M],
  ['gpt-4.1-nano-2025-04-14', GROUP_10M],
  ['gpt-4o-mini-2024-07-18', GROUP_10M],
  ['o4-mini-2025-04-16', GROUP_10M],
  ['o3-mini-2025-01-31', GROUP_10M],
  ['o1-mini-2024-09-12', GROUP_10M],
  ['codex-mini-latest', GROUP_10M],
]);

export function groupForModel(model) {
  return MODEL_GROUP_MAP.get(model) || null;
}

export function asBoolean(value, defaultValue) {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === 0) return value === 1;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return defaultValue;
}

export function getCapsByTier(tier) {
  if (!Number.isInteger(tier) || tier < 1) {
    throw new RangeError(`Invalid tier: ${tier}. tier must be an integer >= 1.`);
  }
  const low = { [GROUP_1M]: 250_000, [GROUP_10M]: 2_500_000 };
  const high = { [GROUP_1M]: 1_000_000, [GROUP_10M]: 10_000_000 };
  return tier <= 2 ? low : high;
}


