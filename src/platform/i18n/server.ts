import { addChinese, LOCALE_COOKIE, parseLocale, type Locale } from './locale';
import screens from './zh-screens.json';

addChinese(screens);

/** The language chosen in the browser that sent this request. */
export function requestLocale(request: Request): Locale {
  const cookie = request.headers.get('cookie') ?? '';
  const found = cookie.match(new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE}=([^;]*)`));
  return parseLocale(found?.[1]);
}
