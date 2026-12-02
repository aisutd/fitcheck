import { router } from 'expo-router';
import { persistConfirmedProfile } from './src/features/quiz/commitProfile';
import { useEffect, useRef, useState } from 'react';
import { FitCheckContext, useFitCheck } from './src/fitcheckContext';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  createBlankAnswers,
  hasAnyAnswer,
  sameAnswers,
  QUIZ_SCHEMA_VERSION,
} from './src/features/quiz/quizModel';
import {
  loadQuizState,
  removeQuizDraft,
  saveQuizDraft,
  saveStyleProfile,
} from './src/features/quiz/quizStorage';
import {
  createEmptyWardrobeState,
  setWardrobeMode,
} from './src/features/wardrobe/wardrobeModel';
import {
  loadWardrobeState,
  saveWardrobeState,
} from './src/features/wardrobe/wardrobeStorage';
import { accountsAvailable, accountsReady, currentAccount, logOut as endSession, openAccount } from './src/features/account/account';
import { getPrivacyClient } from './src/features/privacy/lib/supabase';
import LoginScreen from './src/screens/LoginScreen';
import KnowYouQuizScreen from './src/screens/KnowYouQuizScreen';
import SuggestScreen from './src/screens/SuggestScreen';
import WardrobeScreen from './src/screens/WardrobeScreen';

function AppLoadingScreen() {
  return (
    <SafeAreaView style={loadingStyles.safeArea}>
      <View style={loadingStyles.content}>
        <ActivityIndicator color="#27483C" />
        <Text style={loadingStyles.label}>Opening your style space…</Text>
      </View>
    </SafeAreaView>
  );
}

const loadingStyles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F1F4EF' },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  label: { color: '#6C7771', fontSize: 13 },
});

export { useFitCheck };

export function FitCheckProvider({ children }) {
  // Going home returns to the home screen already open underneath, instead of stacking a second one.
const setScreen = (next) => next === 'suggest' ? router.dismissTo('/') : router.push('/' + next);
  const [draft, setDraft] = useState(null);
  const [profile, setProfile] = useState(null);
  const [storageError, setStorageError] = useState('');
  const [storageReady, setStorageReady] = useState(false);
  const [wardrobeState, setWardrobeState] = useState(createEmptyWardrobeState);
  const wardrobeRef = useRef(wardrobeState);
  const wardrobeWrites = useRef(Promise.resolve());
  const [wardrobeError, setWardrobeError] = useState('');
  const [wardrobeReady, setWardrobeReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // 'off' when accounts aren't set up in this build; otherwise checking → signed-out or ready.
  const [accountState, setAccountState] = useState(() => accountsAvailable() ? 'checking' : 'off');
  const [account, setAccount] = useState(null);
  const [accountNotice, setAccountNotice] = useState('');
  const [hasSavedPhoto, setHasSavedPhoto] = useState(false);
  const [welcomeQuiz, setWelcomeQuiz] = useState(false);

  // justLoggedIn: the 10 questions open after logging in or making an account, not on every page load.
  async function enterAccount(next, justLoggedIn = false) {
    const result = await openAccount(next);
    setAccount(next);
    setHasSavedPhoto(result.hasPhoto);
    setWelcomeQuiz(result.needsQuiz && justLoggedIn);
    setAccountNotice('');
    setLoading(true);
    setAccountState('ready');
    setLoadAttempt((attempt) => attempt + 1);
  }

  useEffect(() => {
    if (!accountsAvailable()) return undefined;
    let active = true, subscription = null;
    accountsReady().then((on) => {
      if (!active) return;
      // Accounts aren't open in Supabase yet (Confirm email is on): keep everything on this device.
      if (!on) { setAccountState('off'); return; }
      // A sign-in that expires or ends in another tab sends the person back to the login screen.
      subscription = getPrivacyClient().auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT' && active) { setAccount(null); setAccountState('signed-out'); }
      }).data.subscription;
      return currentAccount()
        .then((existing) => existing ? enterAccount(existing) : active && setAccountState('signed-out'))
        .catch(() => { if (active) { setAccountNotice('We couldn’t open your account. Please log in again.'); setAccountState('signed-out'); } });
    });
    return () => { active = false; subscription?.unsubscribe(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function logOut() {
    try {
      await endSession();
    } catch (error) {
      setAccountNotice(`You were logged out, but something went wrong: ${error.message}`);
    }
    setAccount(null);
    setDraft(null);
    setProfile(null);
    const empty = createEmptyWardrobeState();
    wardrobeRef.current = empty;
    setWardrobeState(empty);
    setHasSavedPhoto(false);
    setWelcomeQuiz(false);
    setAccountState('signed-out');
  }

  useEffect(() => {
    if (accountState !== 'ready' || loading || !storageReady || !welcomeQuiz) return;
    setWelcomeQuiz(false);
    openQuiz();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountState, loading, storageReady, welcomeQuiz]);

  useEffect(() => {
    if (accountState !== 'off' && accountState !== 'ready') return undefined;
    let active = true;
    Promise.allSettled([loadQuizState(), loadWardrobeState()])
      .then(([quizResult, wardrobeResult]) => {
        if (!active) return;
        if (quizResult.status === 'fulfilled') {
          setDraft(quizResult.value.draft);
          setProfile(quizResult.value.profile);
          setStorageError('');
          setStorageReady(true);
        } else {
          setStorageError(`Saved quiz data could not be loaded: ${quizResult.reason.message}`);
          setStorageReady(false);
        }
        if (wardrobeResult.status === 'fulfilled') {
          wardrobeRef.current = wardrobeResult.value.state;
          setWardrobeState(wardrobeResult.value.state);
          setWardrobeError(wardrobeResult.value.cleanupWarning);
          setWardrobeReady(true);
        } else {
          setWardrobeError(`Saved wardrobe data could not be loaded: ${wardrobeResult.reason.message}`);
          setWardrobeReady(false);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadAttempt, accountState]);

  async function persistDraft(nextDraft) {
    setDraft(nextDraft);
    try {
      await saveQuizDraft(nextDraft);
      setStorageError('');
    } catch (error) {
      setStorageError(`Quiz progress could not be saved: ${error.message}`);
    }
  }

  function openQuiz() {
    if (!storageReady) return;
    const nextDraft = draft || {
      schemaVersion: QUIZ_SCHEMA_VERSION,
      answers: profile
        ? JSON.parse(JSON.stringify(profile.answers))
        : createBlankAnswers(),
      currentQuestion: 0,
      updatedAt: new Date().toISOString(),
    };
    setDraft(nextDraft);
    setScreen('quiz');
    persistDraft(nextDraft);
  }

  async function exitQuiz(nextDraft) {
    // Nothing changed from the saved profile: there's nothing to continue, so don't keep a draft.
    const unchanged = profile && sameAnswers(nextDraft.answers, profile.answers);
    if (hasAnyAnswer(nextDraft.answers) && !unchanged) {
      await persistDraft(nextDraft);
    } else {
      try {
        await removeQuizDraft();
        setDraft(null);
        setStorageError('');
      } catch (error) {
        setStorageError(`The quiz draft could not be cleared: ${error.message}`);
      }
    }
    setScreen('suggest');
  }

  async function commitProfile(nextProfile) {
    try {
      const result = await persistConfirmedProfile(nextProfile, {
        saveProfile: saveStyleProfile, clearDraft: removeQuizDraft,
      });
      setProfile(nextProfile);
      if (result.draftCleared) setDraft(null);
      setStorageError(result.warning);
      setScreen('suggest');
    } catch (error) {
      setStorageError(`Your style profile could not be saved: ${error.message}`);
      throw error;
    }
  }

  async function cancelProfileEdit() {
    try {
      await removeQuizDraft();
      setDraft(null);
      setStorageError('');
      setScreen('suggest');
    } catch (error) {
      setStorageError(`Profile changes could not be discarded: ${error.message}`);
    }
  }

  function persistWardrobe(update) {
    const operation = wardrobeWrites.current.then(async () => {
      try {
        const nextState = typeof update === 'function' ? update(wardrobeRef.current) : update;
        await saveWardrobeState(nextState);
        wardrobeRef.current = nextState;
        setWardrobeState(nextState);
        setWardrobeError('');
      } catch (error) {
        setWardrobeError(`Wardrobe changes could not be saved: ${error.message}`);
        throw error;
      }
    });
    wardrobeWrites.current = operation.catch(() => {});
    return operation;
  }

  if (accountState === 'checking') return <AppLoadingScreen />;
  if (accountState === 'signed-out') return <LoginScreen notice={accountNotice} onSignedIn={(next) => enterAccount(next, true)} />;
  return <FitCheckContext.Provider value={{ setScreen, draft, profile, storageError, storageReady, wardrobeState, wardrobeError, wardrobeReady, loading, setLoading, setLoadAttempt, openQuiz, persistWardrobe, exitQuiz, commitProfile, cancelProfileEdit, persistDraft, account, logOut, hasSavedPhoto, setHasSavedPhoto }}>{children}</FitCheckContext.Provider>;
}

export default function App({ activeScreen = 'suggest' }) {
  const screen = activeScreen;
  const { setScreen, draft, profile, storageError, storageReady, wardrobeState, wardrobeError, wardrobeReady, loading, setLoading, setLoadAttempt, openQuiz, persistWardrobe, exitQuiz, commitProfile, cancelProfileEdit, persistDraft } = useFitCheck();
  if (loading) {
    return <AppLoadingScreen />;
  }

  if (screen === 'wardrobe' && wardrobeReady) {
    return (
      <WardrobeScreen
        wardrobeState={wardrobeState}
        storageError={wardrobeError}
        onWardrobeChange={persistWardrobe}
        onClose={() => setScreen('suggest')}
      />
    );
  }

  if (screen === 'quiz') {
    const initialDraft = draft || {
      schemaVersion: QUIZ_SCHEMA_VERSION,
      answers: profile?.answers || createBlankAnswers(),
      currentQuestion: 0,
      updatedAt: new Date().toISOString(),
    };
    return (
      <KnowYouQuizScreen
        initialDraft={initialDraft}
        originalProfile={profile}
        storageError={storageError}
        onSaveDraft={persistDraft}
        onCommit={commitProfile}
        onExit={exitQuiz}
        onCancelEdit={cancelProfileEdit}
      />
    );
  }

  return (
    <SuggestScreen
      profile={profile}
      draft={draft}
      storageError={storageError || wardrobeError}
      storageReady={storageReady}
      wardrobeReady={wardrobeReady}
      wardrobeState={wardrobeState}
      onOpenQuiz={openQuiz}
      onOpenWardrobe={() => {
        if (wardrobeReady) setScreen('wardrobe');
      }}
      onSwitchCloset={(mode) => persistWardrobe((state) => setWardrobeMode(state, mode)).catch(() => {})}
      onRetryStorage={() => {
        setLoading(true);
        setLoadAttempt((attempt) => attempt + 1);
      }}
    />
  );
}
