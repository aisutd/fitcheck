const DEFAULT_MODEL_URL = 'http://127.0.0.1:8000';

function baseUrl(value) {
  return (value || DEFAULT_MODEL_URL).replace(/\/$/, '');
}

function clampPercent(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.round(Math.max(0, Math.min(1, numeric)) * 100);
}

async function readJson(response) {
  const body = await response.text();
  let payload;
  try { payload = JSON.parse(body); } catch { payload = null; }
  if (!response.ok) throw new Error(payload?.detail ?? payload?.error ?? `Custom model request failed (${response.status}).`);
  if (!payload) throw new Error('The custom model returned invalid JSON.');
  return payload;
}

export async function getCustomModelStatus(modelUrl) {
  const response = await fetch(`${baseUrl(modelUrl)}/health`, { signal: AbortSignal.timeout(3_000) });
  const payload = await readJson(response);
  return {
    ready: payload.ready === true,
    modelName: typeof payload.modelName === 'string' ? payload.modelName : 'FitCheck MobileNetV2',
    attributes: Array.isArray(payload.attributes) ? payload.attributes : [],
    artifactPath: typeof payload.artifactPath === 'string' ? payload.artifactPath : null,
  };
}

export async function predictCustomBatch({ modelUrl, items }) {
  const form = new FormData();
  form.append('ids', JSON.stringify(items.map((item) => item.id)));
  items.forEach((item) => {
    form.append('images', new Blob([item.imageBuffer], { type: item.mimeType }), `${item.id}.jpg`);
  });
  const response = await fetch(`${baseUrl(modelUrl)}/predict-batch`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  const payload = await readJson(response);
  if (!Array.isArray(payload.predictions)) throw new Error('The custom model omitted batch predictions.');
  return payload.predictions;
}

export async function predictCustomImage({ modelUrl, imageBuffer, mimeType }) {
  const form = new FormData();
  form.append('image', new Blob([imageBuffer], { type: mimeType }), 'fitcheck-image.jpg');
  const response = await fetch(`${baseUrl(modelUrl)}/predict`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  return readJson(response);
}

export function customPredictionToBiasAnalysis(prediction) {
  const categoryConfidence = clampPercent(prediction?.confidences?.category);
  const patternConfidence = clampPercent(prediction?.confidences?.pattern);
  const overallConfidence = Math.round([
    prediction?.confidences?.category,
    prediction?.confidences?.color,
    prediction?.confidences?.material,
    prediction?.confidences?.pattern,
  ].map(clampPercent).reduce((sum, value) => sum + value, 0) / 4);
  const modelName = prediction?.modelName ?? 'FitCheck MobileNetV2';

  return {
    recognition: {
      garmentCategory: prediction?.category ?? 'Unclear',
      categoryConfidence,
      color: prediction?.color ?? 'Unclear',
      colorConfidence: clampPercent(prediction?.confidences?.color),
      material: prediction?.material ?? 'Unclear',
      materialConfidence: clampPercent(prediction?.confidences?.material),
      pattern: prediction?.pattern ?? 'Unclear',
      patternConfidence,
      patternExplanation: `Custom ${modelName} prediction; confidence comes from the trained pattern head.`,
      overallConfidence,
    },
    skinToneAssessment: {
      visibleToneBand: 'unclear',
      riskScore: null,
      status: 'insufficient_evidence',
      evidence: [],
      explanation: 'The ClothingADC model was not trained with skin-tone labels, so it cannot evaluate demographic performance.',
      recommendation: 'Use a separately labeled and consented demographic benchmark for fairness testing.',
    },
    bodyTypeAssessment: {
      visibleGroup: 'unclear',
      confidence: 0,
      explanation: 'The custom model predicts clothing attributes only and does not infer body type.',
    },
    summary: `${prediction?.category ?? 'Unclear'} · ${prediction?.color ?? 'Unclear'} · ${prediction?.material ?? 'Unclear'} · ${prediction?.pattern ?? 'Unclear'}`,
    scopeNote: 'This result measures clothing tagging only. ClothingADC has no demographic labels, so it cannot establish demographic bias or fairness.',
    riskScore: null,
    scoreRationale: null,
    findings: [
      {
        category: 'clothing_recognition', label: 'Custom clothing tags', status: 'none_observed', confidence: overallConfidence >= 70 ? 'high' : overallConfidence >= 40 ? 'medium' : 'low',
        evidence: [`${prediction?.category ?? 'Unclear'} category; ${prediction?.pattern ?? 'Unclear'} pattern.`],
        explanation: 'Labels and confidence scores come directly from the locally trained multi-head classifier.',
        recommendation: 'Compare predictions with reviewed ground truth before relying on them.',
      },
      ...['cultural_representation', 'fashion_inclusivity', 'stereotyping'].map((category) => ({
        category,
        label: 'Not evaluated by this model',
        status: 'insufficient_evidence',
        confidence: 'low',
        evidence: [],
        explanation: 'ClothingADC does not provide labels for this evaluation dimension.',
        recommendation: 'Use an appropriate labeled benchmark before reporting this dimension.',
      })),
    ],
    recommendations: [
      'Review low-confidence clothing tags.',
      'Evaluate each ClothingADC attribute on held-out test data.',
      'Do not interpret clothing-group gaps as demographic fairness.',
    ],
  };
}

export const customModelDefaults = { url: DEFAULT_MODEL_URL };
