import fetch from 'node-fetch';

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_CONTENT_LENGTH = 5 * 1024 * 1024;
const MAX_ERROR_BODY_LENGTH = 300;

function summarizeErrorBody(body) {
  const collapsed = String(body ?? '').replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_ERROR_BODY_LENGTH) return collapsed;
  return `${collapsed.slice(0, MAX_ERROR_BODY_LENGTH)}...`;
}

export async function fetchUsageByModelUTC({
  project,
  startTimeSec,
  endTimeSec,
  apiKey,
  models,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const params = new URLSearchParams({
    start_time: String(startTimeSec),
    end_time: String(endTimeSec),
    group_by: 'model',
  });
  if (project) params.set('project_ids', project);
  if (models && models.length) {
    for (const m of models) params.append('models', m);
  }

  const url = `https://api.openai.com/v1/organization/usage/completions?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: controller.signal,
    });

    const contentLength = res.headers?.get?.('content-length');
    if (contentLength !== null && contentLength !== undefined) {
      const size = Number(contentLength);
      if (Number.isFinite(size) && size > MAX_CONTENT_LENGTH) {
        throw new Error(`Usage API response too large: ${size} bytes`);
      }
    }

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Usage API error: ${res.status} ${summarizeErrorBody(body)}`);
    }
    const data = await res.json();

    // Convert to Map<model, {input, output, total}>
    const byModel = new Map();
    for (const bucket of data.data ?? []) {
      for (const row of bucket.results ?? []) {
        const model = row.model;
        if (!model) continue;
        const current = byModel.get(model) || { input: 0, output: 0, total: 0 };
        const input = Number(row.input_tokens ?? row.prompt_tokens ?? 0);
        const output = Number(row.output_tokens ?? row.completion_tokens ?? 0);
        const total = Number(row.total_tokens ?? (input + output));
        if (!Number.isFinite(input) || !Number.isFinite(output) || !Number.isFinite(total)) {
          console.error(`Warning: skipping usage row with non-finite token values for model ${model}`);
          continue;
        }
        byModel.set(model, { input: current.input + input, output: current.output + output, total: current.total + total });
      }
    }
    return byModel;
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`Usage API request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
