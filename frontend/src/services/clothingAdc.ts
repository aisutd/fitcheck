import AsyncStorage from '@react-native-async-storage/async-storage';

import { ClothingAdcEvaluation, ClothingAdcSample, ClothingAdcStatus } from '../types/clothingAdc';

const API_BASE_URL = (process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8787').replace(/\/$/, '');
const HISTORY_KEY = '@fitcheck/clothing-adc-evaluations/v1';

async function readJson<T>(response: Response): Promise<T> {
  const payload = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? 'The request could not be completed.');
  return payload;
}

export async function loadClothingAdcSample(): Promise<ClothingAdcSample> {
  const response = await fetch(`${API_BASE_URL}/api/datasets/clothing-adc/sample?split=train&offset=0&limit=100`);
  return readJson<ClothingAdcSample>(response);
}

export async function loadClothingAdcStatus(): Promise<ClothingAdcStatus> {
  const response = await fetch(`${API_BASE_URL}/api/datasets/clothing-adc/status`);
  return readJson<ClothingAdcStatus>(response);
}

export async function runClothingAdcEvaluation(): Promise<ClothingAdcEvaluation> {
  const response = await fetch(`${API_BASE_URL}/api/datasets/clothing-adc/evaluate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ split: 'train', offset: 0, limit: 100 }),
  });
  return readJson<ClothingAdcEvaluation>(response);
}

export async function loadClothingAdcHistory(): Promise<ClothingAdcEvaluation[]> {
  const serialized = await AsyncStorage.getItem(HISTORY_KEY);
  if (!serialized) return [];
  try {
    const history = JSON.parse(serialized) as unknown;
    return Array.isArray(history) ? history as ClothingAdcEvaluation[] : [];
  } catch {
    return [];
  }
}

export async function saveClothingAdcEvaluation(evaluation: ClothingAdcEvaluation) {
  const history = await loadClothingAdcHistory();
  const next = [evaluation, ...history.filter((item) => item.id !== evaluation.id)].slice(0, 10);
  await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  return next;
}
