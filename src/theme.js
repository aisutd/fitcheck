import { Platform } from 'react-native';

// iOS has no font named "serif".
export const SERIF = Platform.select({ ios: 'Georgia', default: 'serif' });
export const theme = { paper: '#FAF9F6', ink: '#243528', muted: '#61675F', line: '#D9DCD1', wash: '#E8EDDF', white: '#FFFFFF', error: '#8A392C' };
