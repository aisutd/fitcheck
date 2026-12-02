import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ui } from '../components/FeaturePage';
import { theme } from '../theme';

export default function LoginScreen({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const passwordRef = useRef(null);

  function submit() {
    if (!username.trim() || !password.trim()) {
      setError('Please enter your username and password.');
      return;
    }
    setError('');
    onLogin();
  }

  return (
    <SafeAreaView style={styles.page}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
          <View style={styles.content}>
            <Text style={styles.wordmark}>fitcheck<Text style={styles.wordmarkDot}>.</Text></Text>
            <Text accessibilityRole="header" style={styles.title}>Welcome back.</Text>
            <Text style={styles.subtitle}>Log in to your style space.</Text>
            <View style={styles.form}>
              <Text style={styles.label}>Username</Text>
              <TextInput accessibilityLabel="Username" autoCapitalize="none" autoCorrect={false} autoComplete="username" value={username} onChangeText={setUsername} returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} style={ui.input} />
              <Text style={styles.label}>Password</Text>
              <TextInput ref={passwordRef} accessibilityLabel="Password" autoCapitalize="none" autoCorrect={false} autoComplete="current-password" secureTextEntry value={password} onChangeText={setPassword} returnKeyType="go" onSubmitEditing={submit} style={ui.input} />
              {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
              <Pressable accessibilityRole="button" onPress={submit} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
                <Text style={styles.buttonText}>Log In</Text><Text style={styles.arrow}>→</Text>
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
  wordmark: { color: theme.ink, fontSize: 34, fontWeight: '700', letterSpacing: -2 },
  wordmarkDot: { color: '#8D9C69' },
  title: { marginTop: 32, fontFamily: 'serif', fontSize: 36, color: theme.ink },
  subtitle: { marginTop: 10, color: theme.muted, fontSize: 14, lineHeight: 22 },
  form: { marginTop: 28, gap: 12 },
  label: { color: theme.ink, fontSize: 14, fontWeight: '600' },
  button: { minHeight: 48, marginTop: 8, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, backgroundColor: theme.ink, borderRadius: 3 },
  buttonText: { color: theme.white, fontSize: 13, fontWeight: '600' },
  arrow: { color: theme.white, fontSize: 20 },
  pressed: { opacity: 0.75 },
});
