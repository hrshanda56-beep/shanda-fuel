/**
 * A page inside this app that a person came from, so Settings can offer a way back. Only the
 * daily operations pages qualify, so the link can never lead somewhere else.
 */
export function safeDayReturnPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return /^\/operations\/daily(\?[A-Za-z0-9_?&=%.-]*)?$/.test(value) ? value : undefined;
}
