/** Re-render a component whenever the active locale changes. */
import { useSyncExternalStore } from 'react';
import { getLocale, onLocaleChange } from '../lib/i18n';

export function useLocale(): string {
  return useSyncExternalStore(onLocaleChange, getLocale, getLocale);
}
