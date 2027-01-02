import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@clerk/nextjs', () => ({
  useReverification: () => vi.fn(),
  useClerk: () => ({ loaded: true }),
}));

import { NoteEditor } from './note-editor';

const register = {
  depots: [],
  trucks: [],
  transporters: [],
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
        sords: [],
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

  it('shows a draft with no S-ORD number on the check screen, with its own Change', () => {
    const existing = {
      id: 'd',
      version: 1,
      status: 'DRAFT',
      depotName: 'Feruka Depot',
      depotAttention: 'The Depot Manager',
      issueDate: '2026-12-07',
      validUntil: null,
      releaseOrderRef: null,
      buyerName: null,
      truckReg: 'AEJ 1',
      trailerReg: null,
      transporterName: null,
      driverName: 'Tendai',
      driverIdNumber: null,
      driverPhone: null,
      signMode: 'HAND',
      applyStamp: false,
      showLetterhead: true,
      notes: null,
      signers: [],
      lines: [
        { description: 'Unleaded Petrol', sOrdNumber: '', quantity: '30000', unitLabel: 'Litres' },
      ],
    } as never;
    const html = renderToStaticMarkup(
      createElement(NoteEditor, {
        tenantId: 't',
        legalEntityId: 'l',
        existing,
        register,
        fuels: [],
        customers: [],
        sords: [],
        capabilities: { sign: false } as never,
        today: '2026-12-07',
        onSaved: () => {},
        onCancel: () => {},
      }),
    );
    expect(html).toContain('Check the release note');
    expect(html).toContain('S-ORD number');
    expect(html).toContain('<em>Add</em>');
  });
});
