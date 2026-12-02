import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@clerk/nextjs', () => ({ useReverification: () => vi.fn() }));

import { NoteEditor } from './note-editor';

const register = {
  depots: [],
  trucks: [],
  drivers: [],
  signatories: [],
  settings: { hasStamp: false, defaultAttention: 'NOIC Depot Manager' },
} as never;

describe('release note guide', () => {
  it('opens on one question, not the old all-in-one form', () => {
    const html = renderToStaticMarkup(
      createElement(NoteEditor, {
        tenantId: 't',
        legalEntityId: 'l',
        existing: null,
        register,
        fuels: [],
        customers: [],
        capabilities: { sign: false } as never,
        today: '2026-11-30',
        onSaved: () => {},
        onCancel: () => {},
      }),
    );
    expect(html).toContain('Which depot is the fuel released to?');
    expect(html).not.toContain('Who is the fuel released to?');
    expect(html).not.toContain('S-ORD number');
  });
});
