import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Wordmark } from '../components/BackLink';
import { ui } from '../components/FeaturePage';
import { createAccount, logIn } from '../features/account/account';
import { SERIF, theme } from '../theme';

// Khushi's login design, connected to real accounts. Each account has its own closet, answers and photo.
export default function LoginScreen({ onSignedIn, notice = '' }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef(null);
  const creating = mode === 'create';

  async function submit() {
    if (busy) return;
    if (!username.trim() || !password) {
      setError('Please enter your username and password.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const account = creating ? await createAccount(username, password) : await logIn(username, password);
      await onSignedIn(account, creating);
    } catch (problem) {
      setError(problem.message);
      setBusy(false);
    }
  }

  function switchMode() {
    setMode(creating ? 'login' : 'create');
    setError('');
  }

  return (
    <SafeAreaView style={styles.page}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
          <View style={styles.content}>
            <Wordmark />
            <Text accessibilityRole="header" style={styles.title}>{creating ? 'Make your style space.' : 'Welcome back.'}</Text>
            <Text style={styles.subtitle}>{creating
              ? 'Pick a username and password. Your closet, quiz answers and photo stay with your account.'
              : 'Log in to your style space.'}</Text>
            {notice ? <Text accessibilityRole="alert" style={[ui.error, styles.notice]}>{notice}</Text> : null}
            <View style={styles.form}>
              <Text style={styles.label}>Username</Text>
              <TextInput accessibilityLabel="Username" autoCapitalize="none" autoCorrect={false} autoComplete="username" value={username}
                onChangeText={setUsername} returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} maxLength={24} style={ui.input} />
              <Text style={styles.label}>Password</Text>
              <TextInput ref={passwordRef} accessibilityLabel="Password" autoCapitalize="none" autoCorrect={false}
                autoComplete={creating ? 'new-password' : 'current-password'} secureTextEntry value={password} onChangeText={setPassword}
                returnKeyType="go" onSubmitEditing={submit} maxLength={72} style={ui.input} />
              {creating ? <Text style={styles.hint}>At least 8 characters. Usernames can use letters, numbers, dots, dashes and underscores.</Text> : null}
              {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
              <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={submit}
                style={({ pressed }) => [styles.button, (pressed || busy) && styles.pressed]}>
                <Text style={styles.buttonText}>{busy ? (creating ? 'Making your account…' : 'Logging in…') : creating ? 'Create account' : 'Log In'}</Text>
                <Text style={styles.arrow}>→</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={switchMode} disabled={busy} style={styles.switch}>
                <Text style={styles.switchText}>{creating ? 'Have an account? Log in' : 'New here? Create an account'}</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.paper },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  content: { width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { marginTop: 32, fontFamily: SERIF, fontSize: 36, color: theme.ink },
  subtitle: { marginTop: 10, color: theme.muted, fontSize: 14, lineHeight: 22 },
  notice: { marginTop: 14 },
  form: { marginTop: 28, gap: 12 },
  label: { color: theme.ink, fontSize: 14, fontWeight: '600' },
  hint: { color: theme.muted, fontSize: 12, lineHeight: 18 },
  button: { minHeight: 48, marginTop: 8, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, backgroundColor: theme.ink, borderRadius: 3 },
  buttonText: { color: theme.white, fontSize: 13, fontWeight: '600' },
  arrow: { color: theme.white, fontSize: 20 },
  pressed: { opacity: 0.75 },
  switch: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  switchText: { color: theme.ink, fontSize: 13, fontWeight: '600', textDecorationLine: 'underline' },
});
