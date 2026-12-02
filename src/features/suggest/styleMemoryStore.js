import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';
import { emptyStyleMemory, validStyleMemory } from './styleMemoryModel';
import { notifyLocalChange } from '../account/localChanges';
const KEY = '@fitcheck/suggest-memory-v1';
const initial = { data: emptyStyleMemory(), ready: false, error: '' };
let snapshot = initial;
let loading = null;
let queue = Promise.resolve();
const listeners = new Set();
function publish(next) { snapshot = next; listeners.forEach((listener) => listener()); }
function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
function getSnapshot() { return snapshot; }
export async function loadStyleMemory() {
  if (snapshot.ready) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      const data = raw === null ? emptyStyleMemory() : JSON.parse(raw);
      if (!validStyleMemory(data)) throw new Error('Saved looks and feedback couldn’t be read.');
      publish({ data, ready: true, error: '' });
    } catch (error) { publish({ ...snapshot, ready: false, error: error.message }); }
    finally { loading = null; }
  })();
  return loading;
}
export function updateStyleMemory(operation) {
  const result = queue.then(async () => {
    if (!snapshot.ready) throw new Error('Saved looks and feedback haven’t loaded yet. Try again in a moment.');
    const data = operation(snapshot.data);
    if (!validStyleMemory(data)) throw new Error('That change couldn’t be saved.');
    await AsyncStorage.setItem(KEY, JSON.stringify(data));
    publish({ data, ready: true, error: '' });
    notifyLocalChange();
    return data;
  });
  queue = result.catch(() => {});
  return result;
}
// Used when an account signs in or out: this device then holds only that account's looks and feedback.
export function replaceStyleMemory(data) {
  const next = validStyleMemory(data) ? data : emptyStyleMemory();
  const result = queue.then(async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    publish({ data: next, ready: true, error: '' });
  });
  queue = result.catch(() => {});
  return result;
}
export async function readStyleMemory() {
  await loadStyleMemory();
  return snapshot.ready ? snapshot.data : null;
}
export function useStyleMemory() {
  const state = useSyncExternalStore(subscribe, getSnapshot, () => initial);
  useEffect(() => { loadStyleMemory(); }, []);
  return state;
}
