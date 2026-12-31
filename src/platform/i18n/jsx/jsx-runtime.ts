// The app's JSX goes through here (tsconfig `jsxImportSource`), so text is translated where it
// is drawn instead of at each of the thousands of places that write it.
import type { ElementType, Key } from 'react';
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from 'react/jsx-runtime';

import { localise } from './shared';

export { Fragment };
export type { JSX } from 'react/jsx-runtime';

const text = (type: ElementType, props: Record<string, unknown>, key?: string) =>
  reactJsx(type, props, key);

export function jsx(type: ElementType, props: Record<string, unknown>, key?: Key) {
  const own = localise(type, props, text);
  return own ? reactJsx(own.type, own.props, key) : reactJsx(type, props, key);
}

export function jsxs(type: ElementType, props: Record<string, unknown>, key?: Key) {
  const own = localise(type, props, text);
  return own ? reactJsxs(own.type, own.props, key) : reactJsxs(type, props, key);
}
