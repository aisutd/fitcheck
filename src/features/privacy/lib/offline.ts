import { createContext, useContext } from 'react';

// When the cloud isn't connected the screen says so once, instead of under every setting.
export const OfflineContext = createContext(false);
export function useOffline() { return useContext(OfflineContext); }
