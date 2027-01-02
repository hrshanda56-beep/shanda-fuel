/**
 * Finds the Chinese for text as it appears on screen: an exact phrase, a sentence with values in
 * it (a `{slot}` key), phrases joined by a separator, or a date.
 */
export type Dictionary = Readonly<Record<string, string>>;

const SEPARATORS = [' · ', ' — ', ' – ', ' | ', ' / '];
const LISTS = [
  ['; ', '；'],
  [', ', '，'],
] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS: Record<string, string> = {
  Mon: '周一',
  Tue: '周二',
  Wed: '周三',
  Thu: '周四',
  Fri: '周五',
  Sat: '周六',
  Sun: '周日',
};

const DAY = String.raw`(?:\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? )?`;
const MONTH = `(${MONTHS.join('|')})[a-z]*`;
const FULL_DATE = new RegExp(String.raw`${DAY}\b(\d{1,2}) ${MONTH}\b(?: (\d{4}))?`, 'g');
const MONTH_YEAR = new RegExp(String.raw`\b${MONTH} (\d{4})\b`, 'g');

const SHORT_MONTH = new RegExp(`^(${MONTHS.join('|')}) (\\d{2})$`);

function dates(text: string): string {
  return text
    .replace(FULL_DATE, (_, weekday?: string, day?: string, month?: string, year?: string) => {
      const date = `${year ? `${year}年` : ''}${MONTHS.indexOf(month!) + 1}月${Number(day)}日`;
      return weekday ? `${date}（${WEEKDAYS[weekday]}）` : date;
    })
    .replace(
      MONTH_YEAR,
      (_, month: string, year: string) => `${year}年${MONTHS.indexOf(month) + 1}月`,
    );
}

type Pattern = {
  expression: RegExp;
  slots: string[];
  chinese: string;
  anchor: string;
  /** How many letters of fixed text it has, so how sure a match is. */
  weight: number;
  /** All of its fixed text, punctuation too, to choose between equally weighted patterns. */
  length: number;
};

/** Below this much fixed text, a slot may not swallow words that have no translation. */
const SURE = 12;
const ENGLISH_WORDS = /(?:^|\s)[a-z]{2,}/;

function compile(dictionary: Dictionary): Pattern[] {
  const patterns: Pattern[] = [];
  for (const [english, chinese] of Object.entries(dictionary)) {
    const pieces = english.split(/\{(\w*)\}/);
    if (pieces.length === 1) continue;
    const literals = pieces.filter((_, index) => index % 2 === 0);
    const weight = literals.join('').replace(/[^A-Za-z]/g, '').length;
    // Too little fixed text would match almost anything.
    if (weight < 2) continue;
    const source = literals
      .map((literal) => literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('(.*?)');
    patterns.push({
      expression: new RegExp(`^${source}$`, 's'),
      slots: pieces.filter((_, index) => index % 2 === 1),
      chinese,
      anchor: literals.reduce((longest, next) => (next.length > longest.length ? next : longest)),
      weight,
      length: literals.join('').length,
    });
  }
  // On a tie the more exact one goes first, so "Filters{}" does not take "Filters: {}".
  return patterns.sort((a, b) => b.weight - a.weight || b.length - a.length);
}

export function createMatcher(dictionary: Dictionary): (text: string) => string {
  let patterns: Pattern[] | undefined;
  const cache = new Map<string, string>();
  const exact = (text: string) => (Object.hasOwn(dictionary, text) ? dictionary[text]! : undefined);

  function phrase(text: string, depth: number): string | undefined {
    const found = exact(text);
    if (found !== undefined) return found;
    if (depth > 3 || !/[A-Za-z]/.test(text)) return undefined;
    // A choice with its count, "Inventory (5)".
    const counted = /^(.+) \((\d+)\)$/.exec(text);
    if (counted) {
      const base = phrase(counted[1]!, depth + 1);
      if (base !== undefined) return `${base}（${counted[2]}）`;
    }
    // Commas and semicolons are ordinary punctuation, so split on them only when every part is known.
    for (const [separator, joiner] of LISTS) {
      if (!text.includes(separator)) continue;
      const done = text
        .split(separator)
        .map((part) => (/[A-Za-z]{2}/.test(part) ? phrase(part, depth + 1) : part));
      // A part that comes back half English means this was a title with a comma, not a list.
      if (done.every((part) => part !== undefined && !/[a-z]{3}/.test(part))) {
        return done.join(joiner);
      }
    }
    patterns ??= compile(dictionary);
    for (const pattern of patterns) {
      if (!text.includes(pattern.anchor)) continue;
      const values = pattern.expression.exec(text);
      if (!values) continue;
      // "{} and {}" must not turn somebody's own description into half Chinese.
      // Nor may it swallow a whole list: "Cash {}" is not "Cash with a collector · Owed by …".
      const loose =
        pattern.weight < SURE &&
        values
          .slice(1)
          .some(
            (value) =>
              value.includes(' · ') ||
              (ENGLISH_WORDS.test(value) && phrase(value, depth + 1) === undefined),
          );
      if (loose) continue;
      let index = 0;
      return pattern.chinese.replace(/\{(\w*)\}/g, (slot, name: string) => {
        // `{0}`, `{1}` pick an unnamed slot by position, so Chinese can reorder or drop one.
        const position = /^\d+$/.test(name)
          ? Number(name)
          : name
            ? pattern.slots.indexOf(name)
            : index++;
        const value = values[position + 1];
        if (value === undefined) return slot;
        // A slot can start with the space that joined two sentences; Chinese needs none.
        return phrase(value.trim(), depth + 1) ?? dates(value);
      });
    }
    // Several sentences joined into one note, each known on its own.
    const sentences = text.split(/(?<=\.) (?=[A-Z])/);
    if (sentences.length > 1) {
      const done = sentences.map((sentence) => phrase(sentence, depth + 1));
      if (done.every((sentence) => sentence !== undefined)) return done.join('');
    }
    for (const separator of SEPARATORS) {
      if (!text.includes(separator)) continue;
      const parts = text.split(separator);
      const done = parts.map((part) => phrase(part, depth + 1));
      if (done.every((part) => part === undefined)) continue;
      return done.map((part, index) => part ?? dates(parts[index]!)).join(separator);
    }
    // The two rules below come last, so they never replace a translation found above.
    // "Office rent (Rent)" is someone's own name for a thing, then its kind. Translate the kind only.
    const kind = /^(.+) \(([^()]+)\)$/.exec(text);
    const knownKind = kind ? exact(kind[2]!) : undefined;
    if (knownKind !== undefined) {
      return `${phrase(kind![1]!, depth + 1) ?? kind![1]}（${knownKind}）`;
    }
    // "Harare Road: message" names the station first; translate the message and keep the name.
    // Whole strings only: a colon inside a longer sentence is ordinary punctuation.
    const named = depth === 0 ? /^([^:]+): (.+)$/.exec(text) : null;
    if (named) {
      const message = phrase(named[2]!, depth + 1);
      if (message !== undefined) return `${phrase(named[1]!, depth + 1) ?? named[1]}：${message}`;
    }
    return undefined;
  }

  return (text) => {
    const cached = cache.get(text);
    if (cached !== undefined) return cached;
    // JSX and templates leave spacing around a phrase that the dictionary key does not have.
    const core = text.replace(/\s+/g, ' ').trim();
    // Chart labels write a month and short year, "Jan 26", which is not a day of the month.
    const short = SHORT_MONTH.exec(core);
    const found = short
      ? `${short[2]}年${MONTHS.indexOf(short[1]!) + 1}月`
      : (phrase(core, 0) ?? dates(core));
    const result =
      found === core
        ? text
        : `${/^\s/.test(text) ? ' ' : ''}${found}${/\s$/.test(text) ? ' ' : ''}`;
    if (cache.size > 5000) cache.clear();
    cache.set(text, result);
    return result;
  };
}
