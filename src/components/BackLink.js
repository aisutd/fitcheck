import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';
import { theme } from '../theme';

// One way back, worded the same on every screen.
/** @param {{ onPress?: () => void, label?: string, style?: any }} props */
export default function BackLink({ onPress, label = 'Home', style }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label === 'Home' ? 'Back to home' : 'Go back'} onPress={onPress || (() => router.replace('/'))}
    style={[styles.link, style]}><Text style={styles.text}>← {label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  link: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', paddingRight: 12 },
  text: { color: theme.ink, fontSize: 14, fontWeight: '700' },
});
