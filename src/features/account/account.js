import AsyncStorage from '@react-native-async-storage/async-storage';
import { accountsOn, activityApiUrl } from '../privacy/lib/activityConfig';
import { getPrivacyClient } from '../privacy/lib/supabase';
import { loadQuizState, removeQuizDraft, removeStyleProfile, saveQuizDraft, saveStyleProfile } from '../quiz/quizStorage';
import { readStyleMemory, replaceStyleMemory } from '../suggest/styleMemoryStore';
import { createEmptyWardrobeState, isWardrobeState, setWardrobeMode } from '../wardrobe/wardrobeModel';
import { loadWardrobeState, saveWardrobeState } from '../wardrobe/wardrobeStorage';
import { onLocalChange, withoutNotifying } from './localChanges';
import { accountError, emailFor, usernameFrom, usernameProblem } from './accountModel';

const OWNER_KEY = '@fitcheck/account-owner';
const DIRTY_KEY = '@fitcheck/account-unsaved';
// Other per-device records that belong to whoever is signed in.
const PRIVATE_KEYS = ['@fitcheck/saved-bias-analyses/v1'];

function accountsBuilt() {
  return Boolean(accountsOn && process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY && activityApiUrl);
}

// null until accountsReady() has asked Supabase; then true or false for this visit.
let live = null;
export function accountsAvailable() {
  return accountsBuilt() && live !== false;
}

// Accounts turn themselves on: once Supabase lets new accounts in without an email ("Confirm email" off),
// the next visit shows the login screen. Until then the app works on this device only, as before accounts.
// Someone already logged in always stays in their account.
export async function accountsReady() {
  if (!accountsBuilt()) return false;
  try {
    const { data } = await getPrivacyClient().auth.getSession();
    if (data.session?.user && !data.session.user.is_anonymous) return (live = true);
  } catch { /* No saved session; ask Supabase below. */ }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY }, signal: controller.signal });
    const settings = response.ok ? await response.json() : {};
    live = settings.mailer_autoconfirm === true && settings.external?.email !== false;
  } catch { live = false; }
  finally { clearTimeout(timer); }
  return live;
}

function toAccount(user) {
  if (!user || user.is_anonymous || !user.email) return null;
  return { id: user.id, username: user.user_metadata?.username || usernameFrom(user.email) };
}

export async function currentAccount() {
  const { data, error } = await getPrivacyClient().auth.getSession();
  if (error) throw error;
  return toAccount(data.session?.user);
}

export async function logIn(username, password) {
  const problem = usernameProblem(username);
  if (problem) throw new Error(problem);
  const { data, error } = await getPrivacyClient().auth.signInWithPassword({ email: emailFor(username), password });
  if (error) throw new Error(accountError(error));
  return toAccount(data.user);
}

export async function createAccount(username, password) {
  const problem = usernameProblem(username);
  if (problem) throw new Error(problem);
  if (password.length < 8) throw new Error('Use at least 8 characters for your password.');
  const name = username.trim().toLowerCase();
  const { data, error } = await getPrivacyClient().auth.signUp({ email: emailFor(name), password, options: { data: { username: name } } });
  if (error) throw new Error(accountError(error));
  // Supabase answers a taken name with a user that has no sign-in methods.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('That username is taken. Pick another one.');
  if (!data.session) throw new Error('Your account was made, but it can’t be used until email confirmation is turned off in FitCheck’s account settings.');
  return toAccount(data.user);
}

async function authorized(path, init = {}) {
  const { data, error } = await getPrivacyClient().auth.getSession();
  if (error) throw error;
  if (!data.session) throw new Error('Please log in again.');
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${data.session.access_token}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(`${activityApiUrl}${path}`, { ...init, headers, signal: controller.signal });
    if (response.status >= 500) throw new Error('FitCheck’s account service isn’t answering right now. Try again in a minute.');
    if (!response.ok && response.status !== 404) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.detail || body.error || 'Your account couldn’t be reached. Try again.');
    }
    return response;
  } catch (error) {
    throw controller.signal.aborted ? new Error('Your account took too long to answer. Try again.') : error;
  } finally { clearTimeout(timer); }
}

async function snapshot(username) {
  const [{ state: wardrobe }, quiz, styleMemory] = await Promise.all([loadWardrobeState(), loadQuizState(), readStyleMemory()]);
  return { username, wardrobe, quizDraft: quiz.draft, profile: quiz.profile, ...(styleMemory ? { styleMemory } : {}) };
}

// Replaces everything on this device with one account's data (or a fresh start).
async function writeLocal(data) {
  await withoutNotifying(async () => {
    const wardrobe = isWardrobeState(data?.wardrobe) ? data.wardrobe : setWardrobeMode(createEmptyWardrobeState(), 'demo');
    await saveWardrobeState(wardrobe);
    if (data?.profile) await saveStyleProfile(data.profile); else await removeStyleProfile();
    if (data?.quizDraft) await saveQuizDraft(data.quizDraft); else await removeQuizDraft();
    await replaceStyleMemory(data?.styleMemory);
    await AsyncStorage.multiRemove(PRIVATE_KEYS);
  });
}

let session = null;
let timer = null;
let saving = Promise.resolve();
let stopListening = () => {};
const statusListeners = new Set();
let status = { state: 'idle', message: '' };
function setStatus(next) { status = next; statusListeners.forEach((listener) => listener(status)); }
export function onBackupStatus(listener) { statusListeners.add(listener); listener(status); return () => statusListeners.delete(listener); }

function save() {
  if (!session) return saving;
  const owner = session;
  saving = saving.then(async () => {
    if (session !== owner) return;
    try {
      setStatus({ state: 'saving', message: '' });
      const body = JSON.stringify(await snapshot(owner.username));
      await authorized('/account/data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      await AsyncStorage.removeItem(DIRTY_KEY);
      setStatus({ state: 'saved', message: '' });
    } catch (error) {
      setStatus({ state: 'error', message: `Your latest changes are saved on this device but not yet in your account. ${error.message}` });
    }
  });
  return saving;
}

function scheduleSave() {
  if (!session) return;
  AsyncStorage.setItem(DIRTY_KEY, session.id).catch(() => {});
  clearTimeout(timer);
  timer = setTimeout(save, 1500);
}

// Called once a person is signed in: brings their closet, answers and saved looks onto this device.
// Returns whether the account still needs the style quiz.
export async function openAccount(account) {
  stopListening();
  session = null;
  const response = await authorized('/account/data');
  const { data, has_photo: hasPhoto } = await response.json();
  const [owner, unsaved] = await AsyncStorage.multiGet([OWNER_KEY, DIRTY_KEY]).then((pairs) => pairs.map(([, value]) => value));
  let claimLocal = false;
  if (owner === account.id && unsaved === account.id) {
    claimLocal = true; // Changes made here that never reached the account win.
  } else if (data) {
    await writeLocal(data);
  } else if (owner === null && await hasLocalData()) {
    claimLocal = true; // A closet made on this device before accounts existed becomes this account's.
  } else {
    await writeLocal(null);
  }
  await AsyncStorage.setItem(OWNER_KEY, account.id);
  session = account;
  stopListening = onLocalChange(scheduleSave);
  if (claimLocal) await save();
  const quiz = await loadQuizState();
  return { needsQuiz: !quiz.profile, hasPhoto: Boolean(hasPhoto) };
}

async function hasLocalData() {
  const [{ state }, quiz, memory] = await Promise.all([loadWardrobeState(), loadQuizState(), readStyleMemory()]);
  return Boolean(state.personalItems.length || state.wishlistItems.length || quiz.profile || quiz.draft || memory?.saved.length || memory?.feedback.length);
}

export async function logOut() {
  clearTimeout(timer);
  if (session) await save();
  stopListening();
  stopListening = () => {};
  session = null;
  setStatus({ state: 'idle', message: '' });
  // The next person on this device starts fresh; the account keeps its copy.
  await writeLocal(null);
  await AsyncStorage.setItem(OWNER_KEY, '');
  await AsyncStorage.removeItem(DIRTY_KEY);
  await getPrivacyClient().auth.signOut({ scope: 'local' });
}

// After "Delete my data": the account copy is gone, so this device's copy goes too (without backing it up again).
export async function clearDeviceCopy() {
  clearTimeout(timer);
  await saving;
  await writeLocal(null);
  await AsyncStorage.removeItem(DIRTY_KEY);
}

// The person's saved photo for Try on. Kept on the FitCheck computer under their account only.
export async function loadSavedPhoto() {
  const response = await authorized('/account/photo');
  if (response.status === 404) return null;
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Your saved photo couldn’t be opened.'));
    reader.readAsDataURL(blob);
  });
}

export async function savePhoto(uri) {
  const blob = await (await fetch(uri)).blob();
  await authorized('/account/photo', { method: 'POST', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: blob });
}

export async function forgetSavedPhoto() {
  await authorized('/account/photo', { method: 'DELETE' });
}
