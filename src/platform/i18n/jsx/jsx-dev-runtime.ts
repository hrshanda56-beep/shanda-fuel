import type { ElementType, Key } from 'react';
import { Fragment, jsxDEV as reactJsxDEV } from 'react/jsx-dev-runtime';
import { jsx as reactJsx } from 'react/jsx-runtime';

import { localise } from './shared';

export { Fragment };
export type { JSX } from 'react/jsx-runtime';

const text = (type: ElementType, props: Record<string, unknown>, key?: string) =>
  reactJsx(type, props, key);

export function jsxDEV(
  type: ElementType,
  props: Record<string, unknown>,
  key: Key | undefined,
  isStatic: boolean,
  source?: unknown,
  self?: unknown,
) {
  const own = localise(type, props, text);
  return reactJsxDEV(own?.type ?? type, own?.props ?? props, key, isStatic, source as never, self);
}
