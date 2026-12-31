import { createMatcher, type Dictionary } from './match';
import { zh } from './zh';

let chinese: Dictionary = zh;
let toChinese = createMatcher(chinese);

/**
 * Screen text is large, so it is added only when somebody reads Chinese. The hand-written
 * entries in zh.ts still win.
 */
export function addChinese(screens: Dictionary) {
  chinese = { ...screens, ...zh };
  toChinese = createMatcher(chinese);
}

export const LOCALES = ['en', 'zh'] as const;
export type Locale = (typeof LOCALES)[number];

/** Which language this browser chose. Not sensitive, so the page itself may write it. */
export const LOCALE_COOKIE = 'shanda_locale';

export const htmlLang: Record<Locale, string> = { en: 'en', zh: 'zh-CN' };

export function parseLocale(value: string | null | undefined): Locale {
  return value === 'zh' ? 'zh' : 'en';
}

export type Translate = (text: string, values?: Record<string, string | number>) => string;

/**
 * The English text is the key, so anything not translated yet reads in English. Placeholders are
 * written as {name} and filled after the lookup.
 */
export function translate(
  locale: Locale,
  text: string,
  values?: Record<string, string | number>,
): string {
  // A template with its values supplied is looked up as written; anything else may be matched.
  const found =
    locale !== 'zh'
      ? text
      : Object.hasOwn(chinese, text)
        ? chinese[text]!
        : values
          ? text
          : toChinese(text);
  if (!values) return found;
  return found.replace(/\{(\w+)\}/g, (slot, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : slot,
  );
}
