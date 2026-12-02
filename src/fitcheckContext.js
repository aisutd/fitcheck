import { createContext, useContext } from 'react';

/** @type {import('react').Context<any>} */
export const FitCheckContext = createContext(null);
export function useFitCheck() { return useContext(FitCheckContext); }
