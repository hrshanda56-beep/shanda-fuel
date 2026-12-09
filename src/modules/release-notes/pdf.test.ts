import { describe, expect, it } from 'vitest';
import { buildReleaseNotePdf } from './pdf';
import type { ReleaseNoteDetail } from './queries';

/** A header-only JPEG: enough for the PDF writer, which embeds it as-is. */
const jpeg = (w: number, h: number): string =>
  Buffer.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    0x03,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
    0xff,
    0xd9,
  ]).toString('base64');

const base: ReleaseNoteDetail = {
  missingSOrd: [],
  id: 'n',
  status: 'ISSUED',
  docNumber: 'RN-2026-0001',
  releaseOrderRef: 'T-00545',
  buyerName: 'Triumph Energy (Pvt) Ltd',
  depotName: 'Feruka Depot',
  truckReg: 'AEJ 1234',
  driverName: 'Tendai Moyo',
  issueDate: '2026-11-30',
  totalQuantity: '45000.000',
  version: 1,
  revision: 1,
  customerId: null,
  buyerAddress: '1 Main Road, Harare',
  depotId: null,
  depotAttention: 'The Depot Manager',
  showLetterhead: true,
  validUntil: '2026-12-07',
  truckId: null,
  trailerReg: 'AEJ 1235',
  transporterName: 'Moyo Haulage',
  driverId: null,
  driverIdNumber: '63-123456 A 42',
  driverPhone: '0771 000 000',
  notes: 'Collect before 4pm.',
  signMode: 'HAND',
  signatoryId: null,
  signatoryName: null,
  applyStamp: false,
  letterhead: {
    displayName: 'Shanda Fuel',
    address: 'Station Rd',
    phone: '123',
    email: null,
    taxLabel: 'VAT',
    taxNumber: null,
    tin: null,
    registrationNumber: null,
    footer: 'Thank you',
    logoJpegBase64: null,
    brandColour: '#1A7F5A',
  },
  boardMembers: [],
  authority: { signMode: 'HAND', signatory: null, stamp: null },
  voidReason: null,
  lines: [
    {
      lineNo: 1,
      productId: null,
      description: 'Unleaded Petrol',
      sOrdNumber: 'S-ORD 10453',
      quantity: '30000.000',
      unitLabel: 'Litres',
    },
    {
      lineNo: 2,
      productId: null,
      description: 'Diesel 50ppm',
      sOrdNumber: 'S-ORD 10454',
      quantity: '15000.000',
      unitLabel: 'Litres',
    },
  ],
};

const text = (pdf: Buffer) => pdf.toString('latin1');

describe('release note PDF', () => {
  it('is a well-formed PDF that prints the numbers, S-ORDs, truck and driver', () => {
    const pdf = buildReleaseNotePdf(base);
    const out = text(pdf);
    expect(out.startsWith('%PDF-1.4')).toBe(true);
    expect(out.trimEnd().endsWith('%%EOF')).toBe(true);
    for (const wanted of [
      'RELEASE NOTE',
      'RN-2026-0001',
      'T-00545',
      'S-ORD 10453',
      'S-ORD 10454',
      'AEJ 1234',
      'Tendai Moyo',
      'Feruka Depot',
    ]) {
      expect(out).toContain(wanted);
    }
    expect(out).not.toContain('DRAFT');
    expect(out).toContain('Release to');
  });

  it('drops the buyer, total and driver-received blocks', () => {
    const out = text(buildReleaseNotePdf(base));
    for (const gone of [
      'Release to (buyer)',
      'Triumph Energy',
      'Total quantity',
      'received the load',
    ]) {
      expect(out).not.toContain(gone);
    }
    expect(out).toContain('Attention: The Depot Manager');
  });

  it('prints each signer contact and a board footer band', () => {
    const out = text(
      buildReleaseNotePdf({
        ...base,
        signMode: 'STORED',
        boardMembers: [{ name: 'A. Director', role: 'Director', email: 'a@example.test' }],
        authority: {
          signMode: 'STORED',
          signatory: {
            signatoryId: 's',
            name: 'A. Owner',
            title: 'Director',
            contactNumber: '0771 111 222',
            signatureJpegBase64: null,
          },
          stamp: null,
        },
      }),
    );
    expect(out).toContain('Authorised signatory contact: 0771 111 222');
    expect(out).toContain('A. Director \\(Director\\)');
    expect(out).toContain('a@example.test');
  });

  it('leaves out the letterhead and board band when the tick is off', () => {
    const off = text(
      buildReleaseNotePdf({
        ...base,
        showLetterhead: false,
        boardMembers: [{ name: 'A. Director', role: 'Director', email: 'a@example.test' }],
      }),
    );
    expect(off).not.toContain('Shanda Fuel');
    expect(off).not.toContain('Thank you');
    expect(off).not.toContain('a@example.test');
    // The note itself is still complete.
    expect(off).toContain('RELEASE NOTE');
    expect(off).toContain('S-ORD 10453');
    expect(text(buildReleaseNotePdf(base))).toContain('Shanda Fuel');
  });

  it('shows where a draft signature will go', () => {
    const out = text(
      buildReleaseNotePdf({ ...base, status: 'DRAFT', docNumber: null, signMode: 'STORED' }),
    );
    expect(out).toContain('Signature added when issued');
  });

  it('marks drafts and voided notes', () => {
    expect(text(buildReleaseNotePdf({ ...base, status: 'DRAFT', docNumber: null }))).toContain(
      'DRAFT - not issued',
    );
    const voided = text(
      buildReleaseNotePdf({ ...base, status: 'VOIDED', voidReason: 'Wrong truck' }),
    );
    expect(voided).toContain('VOID');
    expect(voided).toContain('Wrong truck');
  });

  it('embeds the logo, the stored signature and the stamp as separate pictures', () => {
    const pdf = buildReleaseNotePdf({
      ...base,
      signMode: 'STORED',
      authority: {
        signMode: 'STORED',
        signatory: {
          signatoryId: 's',
          name: 'A. Owner',
          title: 'Director',
          signatureJpegBase64: jpeg(120, 40),
        },
        stamp: { stampJpegBase64: jpeg(80, 80) },
      },
      letterhead: { ...base.letterhead!, logoJpegBase64: jpeg(64, 32) },
    });
    const out = text(pdf);
    expect((out.match(/\/Subtype \/Image/g) ?? []).length).toBe(3);
    expect(out).toContain('A. Owner');
    expect(out).toContain('Director');
    expect(out).toContain('/Im1 Do');
    expect(out).toContain('/Im2 Do');
    expect(out).toContain('/Im3 Do');
  });

  it('prints two signers side by side, each with their own picture and contact', () => {
    const signer = (id: string, name: string, number: string, w: number) => ({
      signatoryId: id,
      name,
      title: 'Director',
      contactNumber: number,
      signatureJpegBase64: jpeg(w, 40),
    });
    const out = text(
      buildReleaseNotePdf({
        ...base,
        signMode: 'STORED',
        signatory2Id: 'b',
        authority: {
          signMode: 'STORED',
          signatory: signer('a', 'A. Owner', '0771 111 222', 120),
          signatory2: signer('b', 'B. Partner', '0772 333 444', 90),
          stamp: null,
        },
      }),
    );
    expect((out.match(/\/Subtype \/Image/g) ?? []).length).toBe(2);
    expect(out).toContain('/Im4 Do');
    expect(out).toContain('A. Owner');
    expect(out).toContain('B. Partner');
    expect(out).toContain('Contact: 0771 111 222');
    expect(out).toContain('Contact: 0772 333 444');
  });

  it('prints four signers in two rows, all on one page', () => {
    const signer = (id: string, name: string, number: string, w: number) => ({
      signatoryId: id,
      name,
      title: 'Director',
      contactNumber: number,
      signatureJpegBase64: jpeg(w, 40),
    });
    const pdf = buildReleaseNotePdf({
      ...base,
      signMode: 'STORED',
      signatory2Id: 'b',
      signatory3Id: 'c',
      signatory4Id: 'd',
      authority: {
        signMode: 'STORED',
        signatory: signer('a', 'A. Owner', '0771 111 222', 120),
        signatory2: signer('b', 'B. Partner', '0772 333 444', 90),
        signatory3: signer('c', 'C. Manager', '0773 555 666', 100),
        signatory4: signer('d', 'D. Finance', '0774 777 888', 110),
        stamp: null,
      },
    });
    const out = text(pdf);
    expect((out.match(/\/Subtype \/Image/g) ?? []).length).toBe(4);
    for (const name of ['A. Owner', 'B. Partner', 'C. Manager', 'D. Finance']) {
      expect(out).toContain(name);
    }
    expect(out).toContain('/Im5 Do');
    expect(out).toContain('/Im6 Do');
    expect(out).toContain('Contact: 0774 777 888');
    expect(out).toContain('Page 1 of 1');
  });

  it('prints no picture and a blank signature line for a hand-signed note', () => {
    const out = text(buildReleaseNotePdf(base));
    expect(out).not.toContain('/Subtype /Image');
    expect(out).toContain('Name and signature');
  });

  it('flows a long list onto more pages without losing a line', () => {
    const lines = Array.from({ length: 12 }, (_, i) => ({
      lineNo: i + 1,
      productId: null,
      description: `Product ${i + 1} with a rather long descriptive name`.repeat(2),
      sOrdNumber: `S-ORD ${i + 1}`,
      quantity: '1000.000',
      unitLabel: 'Litres',
    }));
    const out = text(buildReleaseNotePdf({ ...base, lines, notes: 'x '.repeat(900) }));
    expect(out).toContain('S-ORD 12');
    expect(out).toMatch(/Page 1 of [2-9]/);
  });
});
