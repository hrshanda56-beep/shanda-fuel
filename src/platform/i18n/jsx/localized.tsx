'use client';

/** @jsxImportSource react */
import Link from 'next/link';
import { createElement, type ComponentProps, type ReactNode } from 'react';

import { useLocale } from '../client';
import { translate, type Locale } from '../locale';
import { TEXT_ATTRIBUTES } from './attributes';

/** A run of text: one string, or a sentence React received in pieces around some numbers. */
export function T({ parts }: { parts: readonly (string | number)[] }): ReactNode {
  const locale = useLocale();
  const text = parts.join('');
  const found = locale === 'en' ? text : translate(locale, text);
  // Unchanged text is returned as it arrived, so English renders exactly as before.
  return found === text ? parts.map(String) : found;
}

/** An element whose own attributes (or text-only content) need translating. */
export function LocalizedHost({
  localizedTag,
  ...props
}: { localizedTag: string } & Record<string, unknown>) {
  const locale = useLocale();
  if (locale !== 'en') {
    for (const name of TEXT_ATTRIBUTES) {
      const value = props[name];
      if (typeof value === 'string') props[name] = translate(locale, value);
    }
    if (localizedTag === 'option' || localizedTag === 'title') {
      const children = props.children;
      const text = Array.isArray(children) ? children.join('') : children;
      if (typeof text === 'string') {
        // Without a value an option submits its text, which must stay English.
        if (localizedTag === 'option' && props.value === undefined) props.value = text;
        props.children = translate(locale, text);
      }
    }
  }
  return createElement(localizedTag, props);
}

/** next/link draws its own <a>, so its text and labels are translated on the way in. */
export function LocalizedLink({ children, ...props }: ComponentProps<typeof Link>) {
  const locale = useLocale();
  const own = props as Record<string, unknown>;
  if (locale !== 'en') {
    for (const name of TEXT_ATTRIBUTES) {
      const value = own[name];
      if (typeof value === 'string') own[name] = translate(locale, value);
    }
  }
  return createElement(Link, props, translated(locale, children));
}

function translated(locale: Locale, node: ReactNode): ReactNode {
  if (locale === 'en') return node;
  if (typeof node === 'string') return translate(locale, node);
  if (!Array.isArray(node)) return node;
  // Text in pieces is one sentence.
  if (node.every((part) => typeof part === 'string' || typeof part === 'number'))
    return translate(locale, node.join(''));
  return node.map((part) => translated(locale, part));
}
