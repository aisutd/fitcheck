import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';

// The "fitcheck." name, drawn the same way on every screen.
export function Wordmark({ size = 34 }) {
  return <Text accessibilityRole="header" accessibilityLabel="FitCheck" style={[styles.wordmark, { fontSize: size, letterSpacing: -size / 17 }]}>fitcheck<Text style={styles.dot}>.</Text></Text>;
}

// One way back, worded the same on every screen.
/** @param {{ onPress?: () => void, label?: string, style?: any }} props */
export default function BackLink({ onPress, label = 'Home', style }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label === 'Home' ? 'Back to home' : 'Go back'} onPress={onPress || (() => router.replace('/'))}
    style={[styles.link, style]}><Text style={styles.text}>← {label}</Text></Pressable>;
}

// Back link on the left, the name on the right: the top of every screen except Home.
/** @param {{ onBack?: () => void, label?: string }} props */
export function PageHeader({ onBack, label = 'Home' }) {
  return <View style={styles.header}><BackLink onPress={onBack} label={label} /><Wordmark size={26} /></View>;
}
const styles = StyleSheet.create({
  header: { minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottomWidth: 1, borderColor: theme.line, marginBottom: 8 },
  link: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', paddingRight: 12 },
  text: { color: theme.ink, fontSize: 14, fontWeight: '700' },
  wordmark: { color: '#203C32', fontWeight: '700' },
  dot: { color: '#8D9C69' },
});
