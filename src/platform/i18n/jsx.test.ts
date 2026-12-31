import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { jsx } from './jsx/jsx-runtime';
import { T } from './jsx/localized';

function texts(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(texts);
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<{ parts?: string[]; children?: ReactNode }>;
  return element.type === T ? [element.props.parts!.join('')] : texts(element.props.children);
}

describe('jsx runtime', () => {
  it('finds text that a component passed on as a list inside its own list', () => {
    const element = jsx('button', { children: [null, ['Filters', '']] });
    expect(texts(element)).toEqual(['Filters']);
  });
});
