/**
 * An id in a link that is not shaped like an id at all ("/customers/abc") must read exactly like an
 * id that is well formed but unknown: the same "not found" screen, never a data-load error. Pages
 * look the record up with `lookupId(id)`, which is the id itself when it is well formed and a
 * well-formed id that no record has when it is not.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A well-formed id that no record has. */
export const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export function lookupId(value: string): string {
  return isUuid(value) ? value : UNKNOWN_ID;
}
