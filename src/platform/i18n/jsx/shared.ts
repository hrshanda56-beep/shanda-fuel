import Link from 'next/link';
import { Fragment, type ElementType } from 'react';

import { TEXT_ATTRIBUTES } from './attributes';
import { LocalizedHost, LocalizedLink, T } from './localized';

const hasLetters = (value: unknown) => typeof value === 'string' && /[A-Za-z]{2}/.test(value);
const isText = (value: unknown) => typeof value === 'string' || typeof value === 'number';

type Create = (type: ElementType, props: Record<string, unknown>, key?: string) => unknown;

/**
 * Replaces each run of adjacent text with one <T>. The run keeps its length (the rest become
 * null) so later siblings keep their positions and React does not remount them.
 */
function wrapChildren(children: unknown, create: Create): unknown {
  if (hasLetters(children)) return create(T, { parts: [children] });
  if (!Array.isArray(children)) return children;
  let changed = false;
  const next = [...children];
  for (let start = 0; start < next.length;) {
    // `{children}` beside other content arrives as a list inside the list.
    if (Array.isArray(next[start])) {
      const inner = wrapChildren(next[start], create);
      changed ||= inner !== next[start];
      next[start] = inner;
    }
    if (!isText(next[start])) {
      start += 1;
      continue;
    }
    let end = start + 1;
    while (end < next.length && isText(next[end])) end += 1;
    const run = next.slice(start, end);
    if (run.some(hasLetters)) {
      changed = true;
      // Keyed, because the list may be one React was handed at run time.
      next[start] = create(T, { parts: run }, `i18n-${start}`);
      next.fill(null, start + 1, end);
    }
    start = end;
  }
  return changed ? next : children;
}

/**
 * What to actually render for one JSX element. Only plain HTML and SVG elements are touched:
 * every label a component receives ends up in one of them. Returns null to render as written.
 */
export function localise(
  type: unknown,
  props: Record<string, unknown>,
  createText: Create,
): { type: ElementType; props: Record<string, unknown> } | null {
  // Links and fragments hold text too, but are not HTML elements of ours.
  if (type === Link) return { type: LocalizedLink as ElementType, props };
  if (type === Fragment) {
    const own = withChildren(props, createText);
    return own === props ? null : { type: Fragment, props: own };
  }
  if (typeof type !== 'string' || type === 'script' || type === 'style') return null;
  const tag = type;
  // These may only contain a string, so the whole element is translated instead of its text.
  const textOnly = tag === 'option' || tag === 'title';
  if (textOnly || TEXT_ATTRIBUTES.some((name) => name in props)) {
    // A textarea's children are what the person typed, so they stay as they are.
    const own = tag === 'textarea' || textOnly ? props : withChildren(props, createText);
    return { type: LocalizedHost as ElementType, props: { ...own, localizedTag: tag } };
  }
  if (tag === 'textarea') return null;
  const own = withChildren(props, createText);
  return own === props ? null : { type: tag as ElementType, props: own };
}

export function withChildren(props: Record<string, unknown>, create: Create) {
  if (!('children' in props)) return props;
  const children = wrapChildren(props.children, create);
  return children === props.children ? props : { ...props, children };
}
