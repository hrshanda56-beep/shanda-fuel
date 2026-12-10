/**
 * What the server says when a change was made on an out-of-date copy of something (another tab,
 * or another person, moved it on first). Pure, so the screen can recognise it and offer a way out.
 */
export const STALE_VERSION_MESSAGE = 'The forecourt subject version is stale';

export function isStaleVersion(message: string | undefined): boolean {
  return Boolean(message) && message!.startsWith(STALE_VERSION_MESSAGE);
}
