export type ClothingAdcLabels = {
  category: string | null;
  color: string | null;
  material: string | null;
  pattern: string | null;
};

export type ClothingAdcRow = {
  id: string;
  rowIndex: number | null;
  imageUrl: string | null;
  width: number | null;
  height: number | null;
  labels: ClothingAdcLabels;
};

export type ClothingAdcSample = {
  dataset: string;
  split: string;
  offset: number;
  requestedCount: number;
  returnedCount: number;
  apiSource: 'rows' | 'first-rows-fallback';
  license: string;
  labelQuality: string;
  demographicLabelsAvailable: false;
  rows: ClothingAdcRow[];
};

export type ClothingEvaluationGroup = {
  label: string;
  correct: number;
  sampleCount: number;
  accuracy: number;
};

export type ClothingAttributeEvaluation = {
  attribute: 'category' | 'color' | 'material' | 'pattern';
  correct: number;
  compared: number;
  missingPredictions: number;
  accuracy: number | null;
  groupGap: number | null;
  worstGroup?: ClothingEvaluationGroup | null;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  groups: ClothingEvaluationGroup[];
};

export type ClothingAdcEvaluation = {
  id: string;
  dataset: string;
  split: string;
  offset: number;
  sampleCount: number;
  completedCount: number;
  failedCount: number;
  modelName: string;
  startedAt: string;
  completedAt: string;
  overallAccuracy: number | null;
  overallPrecision: number;
  overallRecall: number;
  overallF1: number;
  totalCorrect: number;
  totalCompared: number;
  totalIncorrect: number;
  attributes: Record<'category' | 'color' | 'material' | 'pattern', ClothingAttributeEvaluation>;
  methodology: string;
  fairnessScope: string;
  labelQuality: string;
};

export type ClothingAdcStatus = {
  datasetConfigured: boolean;
  evaluationConfigured: boolean;
  modelName: string | null;
  provider?: 'custom' | 'gemini-fallback' | null;
  attributes: string[];
  demographicMetricsAvailable: false;
};
