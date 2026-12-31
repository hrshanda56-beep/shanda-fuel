'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

import { useLocale } from '@/platform/i18n/client';
import { htmlLang, LOCALE_COOKIE, type Locale } from '@/platform/i18n/locale';

/** One tap switches language. The button names the language it switches to, in that language. */
export function LanguageToggle() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const next: Locale = useLocale() === 'en' ? 'zh' : 'en';
  const label = next === 'zh' ? '切换到中文' : 'Switch to English';

  function switchLanguage() {
    document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = htmlLang[next];
    startTransition(() => router.refresh());
  }

  return (
    <button
      type="button"
      className="shell-language"
      lang={htmlLang[next]}
      aria-label={label}
      title={label}
      aria-busy={pending || undefined}
      onClick={switchLanguage}
    >
      <span aria-hidden="true">{next === 'zh' ? '中' : 'EN'}</span>
    </button>
  );
}
