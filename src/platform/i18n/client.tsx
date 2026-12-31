'use client';

import { createContext, use, useCallback, useContext, useEffect, type ReactNode } from 'react';

import { addChinese, translate, type Locale, type Translate } from './locale';
import { translateTitle } from './title';

// English without a provider, so isolated screens and tests need no setup.
const LocaleContext = createContext<Locale>('en');

let screens: Promise<void> | undefined;

function loadScreens() {
  screens ??= import('./zh-screens.json').then((loaded) => addChinese(loaded.default));
  return screens;
}

export function LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  // Waits before drawing, so Chinese never flashes through English.
  if (locale === 'zh') use(loadScreens());
  useEffect(() => (locale === 'zh' ? translateTitle() : undefined), [locale]);
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

export function useT(): Translate {
  const locale = useLocale();
  return useCallback<Translate>((text, values) => translate(locale, text, values), [locale]);
}
