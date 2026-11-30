import crypto from 'node:crypto';

import { detectImageType } from './imageValidation.js';

const ATTRIBUTES = ['category', 'color', 'material', 'pattern'];

function normalized(value) {
  return typeof value === 'string'
    ? value.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
}

function emptyAttribute(attribute) {
  return { attribute, correct: 0, compared: 0, missingPredictions: 0, accuracy: null, groups: [] };
}

function finalizeAttribute(attribute, records) {
  const result = emptyAttribute(attribute);
  const groups = new Map();

  for (const record of records) {
    if (!record.prediction) continue;
    const truth = record.groundTruth[attribute];
    if (!truth) continue;
    const prediction = record.prediction?.[attribute] ?? null;
    const match = Boolean(prediction) && normalized(prediction) === normalized(truth);
    result.compared += 1;
    if (match) result.correct += 1;
    if (!prediction) result.missingPredictions += 1;
    const group = groups.get(truth) ?? { label: truth, correct: 0, sampleCount: 0, accuracy: 0 };
    group.sampleCount += 1;
    if (match) group.correct += 1;
    groups.set(truth, group);
  }

  result.accuracy = result.compared > 0 ? Math.round((result.correct / result.compared) * 100) : null;
  result.groups = [...groups.values()]
    .map((group) => ({ ...group, accuracy: Math.round((group.correct / group.sampleCount) * 100) }))
    .sort((a, b) => b.sampleCount - a.sampleCount || a.label.localeCompare(b.label));
  const accuracies = result.groups.map((group) => group.accuracy);
  result.groupGap = accuracies.length > 1 ? Math.max(...accuracies) - Math.min(...accuracies) : null;
  result.worstGroup = result.groups.length > 0
    ? [...result.groups].sort((a, b) => a.accuracy - b.accuracy || b.sampleCount - a.sampleCount)[0]
    : null;

  const classLabels = new Set();
  records.forEach((record) => {
    if (!record.prediction || !record.groundTruth[attribute]) return;
    classLabels.add(record.groundTruth[attribute]);
    if (record.prediction[attribute]) classLabels.add(record.prediction[attribute]);
  });
  const perClass = [...classLabels].map((label) => {
    let truePositive = 0;
    let falsePositive = 0;
    let falseNegative = 0;
    records.forEach((record) => {
      if (!record.prediction || !record.groundTruth[attribute]) return;
      const truth = normalized(record.groundTruth[attribute]);
      const prediction = normalized(record.prediction[attribute]);
      const target = normalized(label);
      if (truth === target && prediction === target) truePositive += 1;
      else if (truth !== target && prediction === target) falsePositive += 1;
      else if (truth === target && prediction !== target) falseNegative += 1;
    });
    const precision = truePositive + falsePositive > 0 ? truePositive / (truePositive + falsePositive) : 0;
    const recall = truePositive + falseNegative > 0 ? truePositive / (truePositive + falseNegative) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return { precision, recall, f1 };
  });
  result.precision = perClass.length > 0 ? Math.round((perClass.reduce((sum, metric) => sum + metric.precision, 0) / perClass.length) * 100) : null;
  result.recall = perClass.length > 0 ? Math.round((perClass.reduce((sum, metric) => sum + metric.recall, 0) / perClass.length) * 100) : null;
  result.f1 = perClass.length > 0 ? Math.round((perClass.reduce((sum, metric) => sum + metric.f1, 0) / perClass.length) * 100) : null;
  return result;
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return results;
}

export async function evaluateClothingAdc({ modelName, predictBatch, sample }) {
  const startedAt = new Date().toISOString();
  const downloaded = await mapWithConcurrency(sample.rows, 6, async (row) => {
    if (!row.imageUrl) {
      return { row, imageBuffer: null, mimeType: null, error: 'Image URL unavailable.' };
    }
    try {
      const imageResponse = await fetch(row.imageUrl, { signal: AbortSignal.timeout(30_000) });
      if (!imageResponse.ok) throw new Error(`Image request failed (${imageResponse.status}).`);
      const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
      if (imageBuffer.length === 0 || imageBuffer.length > 8 * 1024 * 1024) throw new Error('Image size is invalid.');
      const responseType = imageResponse.headers.get('content-type')?.split(';')[0] ?? '';
      const mimeType = responseType.startsWith('image/') ? responseType : detectImageType(imageBuffer);
      if (!mimeType) throw new Error('The dataset asset is not a supported JPG, PNG, or WebP image.');
      return { row, imageBuffer, mimeType, error: null };
    } catch (error) {
      return { row, imageBuffer: null, mimeType: null, error: error instanceof Error ? error.message : 'Image download failed.' };
    }
  });

  const predictions = new Map();
  const predictionErrors = new Map();
  const ready = downloaded.filter((item) => item.imageBuffer && item.mimeType);
  for (let index = 0; index < ready.length; index += 8) {
    const batch = ready.slice(index, index + 8);
    try {
      const batchPredictions = await predictBatch(batch.map((item) => ({ id: item.row.id, imageBuffer: item.imageBuffer, mimeType: item.mimeType })));
      batchPredictions.forEach((prediction) => predictions.set(prediction.id, prediction));
      batch.forEach((item) => {
        if (!predictions.has(item.row.id)) predictionErrors.set(item.row.id, 'The model omitted this image from the batch response.');
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Batch prediction failed.';
      batch.forEach((item) => predictionErrors.set(item.row.id, message));
    }
  }

  const records = downloaded.map((item) => ({
    id: item.row.id,
    imageUrl: item.row.imageUrl,
    groundTruth: item.row.labels,
    prediction: predictions.get(item.row.id) ?? null,
    error: item.error ?? predictionErrors.get(item.row.id) ?? null,
  }));

  const completedCount = records.filter((record) => record.prediction).length;
  if (completedCount === 0) throw new Error('The model could not classify any dataset images.');

  const attributes = Object.fromEntries(ATTRIBUTES.map((attribute) => [attribute, finalizeAttribute(attribute, records)]));
  const correct = ATTRIBUTES.reduce((sum, attribute) => sum + attributes[attribute].correct, 0);
  const compared = ATTRIBUTES.reduce((sum, attribute) => sum + attributes[attribute].compared, 0);

  return {
    id: crypto.randomUUID(),
    dataset: sample.dataset,
    split: sample.split,
    offset: sample.offset,
    sampleCount: sample.rows.length,
    completedCount,
    failedCount: records.length - completedCount,
    modelName,
    startedAt,
    completedAt: new Date().toISOString(),
    overallAccuracy: compared > 0 ? Math.round((correct / compared) * 100) : null,
    overallPrecision: Math.round(ATTRIBUTES.reduce((sum, attribute) => sum + (attributes[attribute].precision ?? 0), 0) / ATTRIBUTES.length),
    overallRecall: Math.round(ATTRIBUTES.reduce((sum, attribute) => sum + (attributes[attribute].recall ?? 0), 0) / ATTRIBUTES.length),
    overallF1: Math.round(ATTRIBUTES.reduce((sum, attribute) => sum + (attributes[attribute].f1 ?? 0), 0) / ATTRIBUTES.length),
    totalCorrect: correct,
    totalCompared: compared,
    totalIncorrect: compared - correct,
    attributes,
    records,
    methodology: 'Exact match after case, punctuation, and whitespace normalization. Incomplete image requests are reported and excluded; a missing attribute in a completed prediction counts as incorrect.',
    fairnessScope: 'Clothing-tagging performance only. ClothingADC provides no demographic labels, so this evaluation does not measure demographic bias or fairness.',
    labelQuality: sample.labelQuality,
  };
}
