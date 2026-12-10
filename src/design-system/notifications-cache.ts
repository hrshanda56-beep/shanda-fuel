/**
 * One shared answer for the notifications bell, kept in this browser tab's memory.
 *
 * The bell sits in the shell, and the shell is drawn twice on every page change (once around the
 * loading screen, once around the page), so each bell used to ask the server again. Each ask
 * builds the whole "needs attention" list, several database reads per station. Now every bell for
 * the same organisation and station shares one request in flight and reuses an answer younger
 * than `FRESH_MS`. Opening the bell still asks the server for the latest.
 *
 * Nothing here is a security boundary: the server checks access on every request, and sign-out
 * clears this memory so the next person never sees the last one's list.
 */

export type BellRow = Readonly<{ id: string; title: string; detail?: string; href: string }>;
export type BellPage = Readonly<{ items: readonly BellRow[]; more: number }>;

/** An answer younger than this is reused when a page opens or the window regains focus. */
export const FRESH_MS = 60_000;
/** Enough for a handful of stations and pages; the oldest answers are dropped first. */
const MAX_ENTRIES = 20;

type Entry = { at: number; value?: BellPage; pending?: Promise<BellPage> };

const entries = new Map<string, Entry>();
/** Bumped at sign-out, so a request still in flight then cannot store the last person's list. */
let generation = 0;

export type BellScope = Readonly<{
  tenantId: string;
  legalEntityId?: string;
  stationId?: string;
  page: number;
}>;

export function bellKey({ tenantId, legalEntityId, stationId, page }: BellScope): string {
  return [tenantId, legalEntityId ?? '', stationId ?? '', page].join('|');
}

/** The saved answer for this scope when it is still fresh, so a new bell can show it at once. */
export function readFreshBell(key: string, now = Date.now()): BellPage | undefined {
  const entry = entries.get(key);
  return entry?.value && now - entry.at < FRESH_MS ? entry.value : undefined;
}

/**
 * The bell's list for this scope. Reuses a fresh answer unless `force`, and always joins a
 * request already in flight rather than starting a second one.
 */
export function loadBell(
  key: string,
  fetchPage: () => Promise<BellPage>,
  { force = false, now = Date.now }: { force?: boolean; now?: () => number } = {},
): Promise<BellPage> {
  const entry = entries.get(key);
  if (entry?.pending) return entry.pending;
  if (!force && entry?.value && now() - entry.at < FRESH_MS) return Promise.resolve(entry.value);

  const started = generation;
  const pending = fetchPage().then(
    (value) => {
      if (started === generation) {
        entries.delete(key);
        entries.set(key, { at: now(), value });
        trim();
      }
      return value;
    },
    (error: unknown) => {
      const current = entries.get(key);
      if (started === generation && current?.pending === pending) {
        if (current.value) entries.set(key, { at: current.at, value: current.value });
        else entries.delete(key);
      }
      throw error;
    },
  );
  entries.set(key, { at: entry?.at ?? 0, value: entry?.value, pending });
  trim();
  return pending;
}

/** Sign-out: the next person in this tab starts with nothing. */
export function forgetBell() {
  generation += 1;
  entries.clear();
}

function trim() {
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) return;
    entries.delete(oldest);
  }
}
