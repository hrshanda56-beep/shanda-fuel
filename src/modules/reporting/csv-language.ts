import { translate, type Locale } from '../../platform/i18n/locale';
import { parseCsv, prettyHeader } from './export-documents';

const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

/**
 * A CSV this app produced, with its headings and known phrases in the chosen language. Numbers,
 * names and anything else without a translation are left exactly as they were.
 */
export function csvInLanguage(csv: string, locale: Locale): string {
  if (locale === 'en') return csv;
  return parseCsv(csv)
    .map((row, index) =>
      row
        .map((cell) => quote(translate(locale, index === 0 ? prettyHeader(cell) : cell)))
        .join(','),
    )
    .join('\r\n');
}

/** Excel only reads Chinese in a CSV that starts with a byte-order mark. */
export const csvForExcel = (csv: string, locale: Locale) =>
  locale === 'en' || csv.startsWith('\uFEFF') ? csv : `\uFEFF${csv}`;
