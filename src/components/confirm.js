import { Alert, Platform } from 'react-native';

// Alert buttons do nothing on react-native-web, so deletes silently failed in the browser.
export function confirmAction({ title, message, confirmLabel, onConfirm }) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: onConfirm },
  ]);
}
