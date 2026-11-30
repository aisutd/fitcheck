const DATASET_ID = 'mikelmh025/ClothingADC';
const DATASET_SERVER = 'https://datasets-server.huggingface.co';
const MAX_SAMPLE_SIZE = 100;
const CACHE_TTL_MS = 5 * 60_000;

const cache = new Map();

function textLabel(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeRow(item) {
  const row = item?.row ?? {};
  const image = row.image ?? {};
  return {
    id: textLabel(row.id) ?? `row-${item?.row_idx ?? 'unknown'}`,
    rowIndex: Number.isInteger(item?.row_idx) ? item.row_idx : null,
    imageUrl: textLabel(image.src),
    width: Number.isFinite(image.width) ? image.width : null,
    height: Number.isFinite(image.height) ? image.height : null,
    labels: {
      category: textLabel(row.class),
      color: textLabel(row.color),
      material: textLabel(row.material),
      pattern: textLabel(row.pattern),
    },
  };
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'FitCheck-ClothingADC-Evaluator/1.0' },
    signal: AbortSignal.timeout(60_000),
  });
  const body = await response.text();
  if (!response.ok) {
    let message = body.slice(0, 300);
    try { message = JSON.parse(body)?.error ?? message; } catch { /* keep response text */ }
    throw new Error(`Hugging Face request failed (${response.status}): ${message}`);
  }
  return JSON.parse(body);
}

export async function fetchClothingAdcSample({ split = 'train', offset = 0, limit = 100 } = {}) {
  if (!['train', 'validation', 'test'].includes(split)) throw new Error('Unsupported dataset split.');
  const safeOffset = Math.max(0, Number.isInteger(offset) ? offset : 0);
  const safeLimit = Math.max(1, Math.min(MAX_SAMPLE_SIZE, Number.isInteger(limit) ? limit : MAX_SAMPLE_SIZE));
  const cacheKey = `${split}:${safeOffset}:${safeLimit}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) return cached.value;

  const query = new URLSearchParams({
    dataset: DATASET_ID,
    config: 'default',
    split,
    offset: String(safeOffset),
    length: String(safeLimit),
  });

  let payload;
  let apiSource = 'rows';
  try {
    payload = await fetchJson(`${DATASET_SERVER}/rows?${query}`);
  } catch (rowsError) {
    if (safeOffset !== 0) throw rowsError;
    apiSource = 'first-rows-fallback';
    const firstRows = new URLSearchParams({ dataset: DATASET_ID, config: 'default', split });
    payload = await fetchJson(`${DATASET_SERVER}/first-rows?${firstRows}`);
  }

  const rows = Array.isArray(payload?.rows) ? payload.rows.slice(0, safeLimit).map(normalizeRow) : [];
  if (rows.length === 0) throw new Error('Hugging Face returned no ClothingADC rows.');

  const value = {
    dataset: DATASET_ID,
    split,
    offset: safeOffset,
    requestedCount: safeLimit,
    returnedCount: rows.length,
    apiSource,
    license: 'CC BY 4.0; source images retain their original licenses; research use only.',
    labelQuality: split === 'train' ? 'web-collected noisy labels' : 'human-verified labels',
    demographicLabelsAvailable: false,
    rows,
  };
  cache.set(cacheKey, { savedAt: Date.now(), value });
  return value;
}

export const clothingAdcMetadata = {
  dataset: DATASET_ID,
  maxSampleSize: MAX_SAMPLE_SIZE,
  datasetUrl: `https://huggingface.co/datasets/${DATASET_ID}`,
};
