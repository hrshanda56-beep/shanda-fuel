import { translate, type Locale } from '../../platform/i18n/locale';

/**
 * Chinese in the downloads. Latin text stays in Helvetica; Chinese runs switch to STSong, a font
 * PDF readers carry themselves, so nothing is embedded and no dependency is added.
 */
let current: Locale = 'en';

/** The builders are synchronous, so the language can be held while one of them runs. */
export function inLanguage<Result>(locale: Locale, build: () => Result): Result {
  const before = current;
  current = locale;
  try {
    return build();
  } finally {
    current = before;
  }
}

export function inDocumentLanguage(text: string): string {
  return current === 'en' ? text : translate(current, text);
}

const CHINESE = '\\u2E80-\\u303F\\u3400-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF';
const isChinese = new RegExp(`[${CHINESE}]`);
const chineseRuns = new RegExp(`([${CHINESE}]+)`);

export function isChineseCharacter(character: string): boolean {
  return isChinese.test(character);
}

const hex = (text: string) =>
  [...text].map((character) => character.charCodeAt(0).toString(16).padStart(4, '0')).join('');

const FONT =
  '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H' +
  ' /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light' +
  ' /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000' +
  ' /FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 6' +
  ' /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120' +
  ' /CapHeight 880 /StemV 93 >> >>] >>';

/** A page's content stream as bytes, and the extra font its resources need. */
export function pdfPage(content: string): { content: Buffer; fonts: string } {
  let used = false;
  const out = content.replace(
    /\/(F[12]) (\S+) Tf ([^\n]*?)Td \(((?:\\.|[^\\)])*)\) Tj/g,
    (whole, font: string, size: string, place: string, text: string) => {
      if (!isChinese.test(text)) return whole;
      used = true;
      const runs = text
        .split(chineseRuns)
        .map((run, index) =>
          !run
            ? ''
            : index % 2
              ? `/F3 ${size} Tf <${hex(run)}> Tj`
              : `/${font} ${size} Tf (${run}) Tj`,
        )
        .filter(Boolean)
        .join(' ');
      return `/${font} ${size} Tf ${place}Td ${runs}`;
    },
  );
  return { content: Buffer.from(out, 'latin1'), fonts: used ? ` /F3 ${FONT}` : '' };
}
