/** What the header search offers beyond pages: customers and suppliers, found by name or code. */

export const SEARCH_MIN_CHARS = 2;
export const SEARCH_LIMIT_PER_GROUP = 5;
export const SEARCH_DEBOUNCE_MS = 200;

export type SearchHit = Readonly<{ id: string; name: string; code: string }>;
export type SearchResults = Readonly<{
  customers: readonly SearchHit[];
  suppliers: readonly SearchHit[];
}>;

export const NO_SEARCH_RESULTS: SearchResults = { customers: [], suppliers: [] };

/** Text typed into search, trimmed and collapsed; null when it is too short to search for. */
export function searchTerm(raw: string | null | undefined): string | null {
  const term = (raw ?? '').trim().replace(/\s+/g, ' ');
  return term.length >= SEARCH_MIN_CHARS ? term.slice(0, 80) : null;
}
