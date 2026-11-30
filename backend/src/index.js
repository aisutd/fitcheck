import 'dotenv/config';
import crypto from 'node:crypto';

import express from 'express';
import multer from 'multer';

import { fetchClothingAdcSample } from './clothingAdc.js';
import { evaluateClothingAdc } from './clothingEvaluation.js';
import { customPredictionToBiasAnalysis, getCustomModelStatus, predictCustomBatch, predictCustomImage } from './customModel.js';
import { analyzeWithGemini } from './gemini.js';
import { predictClothingTagBatchWithGemini } from './gemini.js';
import { acceptedImageTypes, isValidImage } from './imageValidation.js';

const app = express();
const schemaVersion = 5;
const port = Number(process.env.PORT ?? 8787);
const model = process.env.GEMINI_MODEL ?? 'gemini-3.8-flash';
const aiProvider = process.env.AI_PROVIDER ?? 'custom';
const customModelUrl = process.env.CUSTOM_MODEL_URL ?? 'http://127.0.0.1:8000';
// Existing installations keep working during the migration. Set false after the custom model is verified.
const allowGeminiFallback = process.env.ALLOW_GEMINI_FALLBACK !== 'false';
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS ?? 'http://localhost:8081,http://localhost:8086,http://localhost:8087,http://localhost:8089,http://localhost:8091,http://localhost:8093,http://localhost:8094,http://localhost:8095')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);
const requestWindows = new Map();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 0 },
  fileFilter: (_request, file, callback) => {
    callback(null, acceptedImageTypes.includes(file.mimetype));
  },
});

app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use((request, response, next) => {
  const origin = request.get('origin');
  if (origin && allowedOrigins.has(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
    response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (request.method === 'OPTIONS') return response.sendStatus(origin && allowedOrigins.has(origin) ? 204 : 403);
  if (origin && !allowedOrigins.has(origin)) return response.status(403).json({ error: 'Origin is not allowed.' });
  next();
});

app.use((request, response, next) => {
  const key = request.ip;
  const now = Date.now();
  const active = (requestWindows.get(key) ?? []).filter((timestamp) => now - timestamp < 10 * 60_000);
  if (active.length >= 20) return response.status(429).json({ error: 'Too many analysis requests. Try again later.' });
  active.push(now);
  requestWindows.set(key, active);
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

async function customStatus() {
  try { return await getCustomModelStatus(customModelUrl); } catch { return { ready: false, modelName: 'FitCheck MobileNetV2', attributes: [], artifactPath: null }; }
}

async function evaluationEngine() {
  if (aiProvider !== 'gemini') {
    const status = await customStatus();
    if (status.ready) {
      return { modelName: status.modelName, provider: 'custom', predictBatch: (items) => predictCustomBatch({ modelUrl: customModelUrl, items }) };
    }
  }
  if ((aiProvider === 'gemini' || allowGeminiFallback) && process.env.GEMINI_API_KEY) {
    return {
      modelName: model,
      provider: 'gemini-fallback',
      predictBatch: (items) => predictClothingTagBatchWithGemini({ apiKey: process.env.GEMINI_API_KEY, items, model }),
    };
  }
  return null;
}

app.get('/health', async (_request, response) => {
  const custom = await customStatus();
  const customActive = custom.ready && aiProvider !== 'gemini';
  const fallbackActive = !customActive && Boolean(process.env.GEMINI_API_KEY && (aiProvider === 'gemini' || allowGeminiFallback));
  response.json({
    ok: true,
    provider: customActive ? 'custom' : fallbackActive ? 'gemini-fallback' : 'custom-unavailable',
    model: customActive ? custom.modelName : fallbackActive ? model : null,
    configured: customActive || fallbackActive,
    customModelReady: custom.ready,
    geminiFallbackEnabled: allowGeminiFallback,
    schemaVersion,
  });
});

app.get('/api/datasets/clothing-adc/sample', async (request, response) => {
  try {
    const sample = await fetchClothingAdcSample({
      split: typeof request.query.split === 'string' ? request.query.split : 'train',
      offset: Number.parseInt(String(request.query.offset ?? '0'), 10),
      limit: Number.parseInt(String(request.query.limit ?? '100'), 10),
    });
    response.json(sample);
  } catch (error) {
    console.error('ClothingADC sample failed', error);
    response.status(502).json({ error: 'The ClothingADC sample could not be loaded.' });
  }
});

app.get('/api/datasets/clothing-adc/status', async (_request, response) => {
  const engine = await evaluationEngine();
  response.json({
    datasetConfigured: true,
    evaluationConfigured: Boolean(engine),
    modelName: engine?.modelName ?? null,
    provider: engine?.provider ?? null,
    attributes: ['category', 'color', 'material', 'pattern'],
    demographicMetricsAvailable: false,
  });
});

app.post('/api/datasets/clothing-adc/evaluate', async (request, response) => {
  const requestId = crypto.randomUUID();
  try {
    const engine = await evaluationEngine();
    if (!engine) return response.status(503).json({ error: 'The custom model is not ready. Train it and start the local inference service.', requestId });
    const sample = await fetchClothingAdcSample({
      split: typeof request.body?.split === 'string' ? request.body.split : 'train',
      offset: Number.isInteger(request.body?.offset) ? request.body.offset : 0,
      limit: Number.isInteger(request.body?.limit) ? request.body.limit : 100,
    });
    const evaluation = await evaluateClothingAdc({ modelName: engine.modelName, predictBatch: engine.predictBatch, sample });
    response.json(evaluation);
  } catch (error) {
    console.error('ClothingADC evaluation failed', requestId, error);
    response.status(502).json({ error: 'The ClothingADC evaluation could not be completed.', requestId });
  }
});

app.post('/api/bias/analyze', upload.single('image'), async (request, response) => {
  const requestId = crypto.randomUUID();
  try {
    if (!request.file) return response.status(400).json({ error: 'A JPG, PNG, or WebP image is required.', requestId });
    if (!isValidImage(request.file.buffer, request.file.mimetype)) {
      return response.status(400).json({ error: 'The uploaded file does not match its image type.', requestId });
    }

    let analysis;
    let responseModel;
    if (aiProvider !== 'gemini') {
      const custom = await customStatus();
      if (custom.ready) {
        const prediction = await predictCustomImage({ modelUrl: customModelUrl, imageBuffer: request.file.buffer, mimeType: request.file.mimetype });
        analysis = customPredictionToBiasAnalysis(prediction);
        responseModel = custom.modelName;
      }
    }
    if (!analysis && (aiProvider === 'gemini' || allowGeminiFallback) && process.env.GEMINI_API_KEY) {
      analysis = await analyzeWithGemini({ apiKey: process.env.GEMINI_API_KEY, imageBuffer: request.file.buffer, mimeType: request.file.mimetype, model });
      responseModel = model;
    }
    if (!analysis) return response.status(503).json({ error: 'The custom model is not ready. Start the local inference service.', requestId });

    response.json({
      ...analysis,
      schemaVersion,
      analysisId: requestId,
      model: responseModel,
      analyzedAt: new Date().toISOString(),
      evidenceScope: 'single_image',
    });
  } catch (error) {
    console.error('Bias analysis failed', requestId, error);
    response.status(502).json({ error: 'The AI analysis could not be completed.', requestId });
  }
});

app.use((error, _request, response, _next) => {
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    return response.status(413).json({ error: 'The image must be 8 MB or smaller.' });
  }
  console.error(error);
  response.status(400).json({ error: 'The upload could not be processed.' });
});

app.listen(port, '0.0.0.0', () => {
  console.log(`FitCheck AI API listening on port ${port}; preferred provider: ${aiProvider}.`);
});
