import { fitText, pdfText } from '../reporting/export-documents';
import { inDocumentLanguage, pdfPage } from '../reporting/pdf-language';
import { formatAmount } from '../sales-documents/format';
import { accentOf, dateText, readJpeg, round, tintOf, width, wrap } from '../sales-documents/pdf';
import type { ReleaseNoteDetail } from './queries';

/**
 * Portrait A4 release note, drawn with the same hand-written PDF helpers as the quotation and
 * invoice (standard Helvetica, no new dependency). Everything printed comes from the stored note
 * and its letterhead and authority copies, so a later change to the company, the stamp or a
 * signature never alters an issued note. Pictures are JPEGs (logo, signature, stamp).
 */

const W = 595;
const H = 842;
const M = 40;
const USABLE = W - 2 * M;
const INK = '0.1 0.16 0.18';
const MUTED = '0.35 0.4 0.42';
const FLOOR = M + 24;
const LOGO_W = 140;
const LOGO_H = 56;
const SIGN_W = 150;
const SIGN_H = 46;
const STAMP_BOX = 96;

type Picture = { name: string; data: Buffer; width: number; height: number };

class Sheet {
  readonly pages: string[][] = [];
  y = 0;
  private ops: string[] = [];

  constructor(private readonly band: string) {
    this.newPage();
  }

  newPage(): void {
    this.ops = [];
    this.pages.push(this.ops);
    this.rect(0, H - 6, W, 6, this.band);
    this.y = H - M;
  }

  text(
    x: number,
    y: number,
    value: string,
    size: number,
    opts: { bold?: boolean; color?: string } = {},
  ) {
    if (!value) return;
    this.ops.push(
      `BT /${opts.bold ? 'F2' : 'F1'} ${size} Tf ${opts.color ?? INK} rg ${round(x)} ${round(y)} Td (${pdfText(value)}) Tj ET`,
    );
  }

  right(
    xRight: number,
    y: number,
    value: string,
    size: number,
    opts: { bold?: boolean; color?: string } = {},
  ) {
    this.text(xRight - width(value, size, opts.bold), y, value, size, opts);
  }

  rect(x: number, y: number, w: number, h: number, color: string): void {
    this.ops.push(`${color} rg ${round(x)} ${round(y)} ${round(w)} ${round(h)} re f`);
  }

  line(x1: number, y: number, x2: number, color = '0.48 0.54 0.56', weight = 0.6): void {
    this.ops.push(
      `${color} RG ${weight} w ${round(x1)} ${round(y)} m ${round(x2)} ${round(y)} l S`,
    );
  }

  box(x: number, y: number, w: number, h: number, color = '0.7 0.74 0.75'): void {
    this.ops.push(`${color} RG 0.8 w ${round(x)} ${round(y)} ${round(w)} ${round(h)} re S`);
  }

  image(name: string, x: number, y: number, w: number, h: number): void {
    this.ops.push(`q ${round(w)} 0 0 ${round(h)} ${round(x)} ${round(y)} cm /${name} Do Q`);
  }

  ensure(need: number): boolean {
    if (this.y - need >= FLOOR) return false;
    this.newPage();
    return true;
  }
}

function picture(base64: string | null | undefined, name: string): Picture | null {
  const jpeg = readJpeg(base64);
  return jpeg ? { name, ...jpeg } : null;
}

/** The largest size that fits the box, keeping the picture's shape. */
function fit(pic: Picture, boxW: number, boxH: number): { w: number; h: number } {
  const scale = Math.min(boxW / pic.width, boxH / pic.height);
  return { w: pic.width * scale, h: pic.height * scale };
}

export function buildReleaseNotePdf(doc: ReleaseNoteDetail): Buffer {
  // The letterhead tick: off means plain paper (for pre-printed stationery), so no company block,
  // closing line or board band is drawn.
  const lh = doc.showLetterhead ? doc.letterhead : null;
  const accent = accentOf(lh?.brandColour);
  const tint = tintOf(accent);
  const p = new Sheet(accent ?? INK);
  const logo = picture(lh?.logoJpegBase64, 'Im1');
  const signature = picture(doc.authority?.signatory?.signatureJpegBase64, 'Im2');
  const stamp = picture(doc.authority?.stamp?.stampJpegBase64, 'Im3');
  const signature2 = picture(doc.authority?.signatory2?.signatureJpegBase64, 'Im4');
  const signature3 = picture(doc.authority?.signatory3?.signatureJpegBase64, 'Im5');
  const signature4 = picture(doc.authority?.signatory4?.signatureJpegBase64, 'Im6');
  const pictures = [logo, signature, stamp, signature2, signature3, signature4].filter(
    (pic): pic is Picture => pic !== null,
  );

  // ---- Letterhead (left), title and numbers (right) ----
  const top = p.y;
  let textX = M;
  let logoBottom = top;
  if (logo) {
    const size = fit(logo, LOGO_W, LOGO_H);
    p.image(logo.name, M, top - size.h, size.w, size.h);
    textX = M + size.w + 12;
    logoBottom = top - size.h - 6;
  }
  const textWidth = USABLE * 0.55 - (textX - M);
  const nameLines = wrap(lh?.displayName ?? '', textWidth, 16, true);
  nameLines.forEach((line, i) => p.text(textX, top - 14 - i * 18, line, 16, { bold: true }));
  let leftY = top - 14 - (nameLines.length - 1) * 18 - 16;
  const companyLines = [
    ...(lh?.address ? wrap(lh.address, textWidth, 9) : []),
    lh?.phone ? `Tel: ${lh.phone}` : '',
    lh?.email ?? '',
    lh?.tin ? `TIN: ${lh.tin}` : '',
    lh?.registrationNumber ? `Company reg. no.: ${lh.registrationNumber}` : '',
    lh?.taxNumber ? `${lh.taxLabel ?? 'Tax no.'}: ${lh.taxNumber}` : '',
  ].filter(Boolean);
  for (const text of companyLines) {
    p.text(textX, leftY, text, 9, { color: MUTED });
    leftY -= 12;
  }
  p.right(W - M, top - 18, 'RELEASE NOTE', 22, { bold: true, color: accent ?? INK });
  let rightY = top - 38;
  const status =
    doc.status === 'DRAFT' ? 'DRAFT - not issued' : doc.status === 'VOIDED' ? 'VOID' : '';
  if (status) {
    p.right(W - M, rightY, status, 10, { bold: true, color: '0.7 0.1 0.1' });
    rightY -= 14;
  }
  const meta: [string, string][] = [];
  if (doc.docNumber) meta.push(['Number', doc.docNumber]);
  meta.push(['Date', dateText(doc.issueDate)]);
  if (doc.releaseOrderRef) meta.push(['Release order no.', doc.releaseOrderRef]);
  if (doc.validUntil) meta.push(['Valid until', dateText(doc.validUntil)]);
  for (const [label, value] of meta) {
    p.right(W - M - 110, rightY, label, 9, { color: MUTED });
    p.right(W - M, rightY, fitText(value, 120, 9), 9, { bold: true });
    rightY -= 12;
  }
  p.y = Math.min(leftY, rightY, logoBottom) - 10;
  p.line(M, p.y, W - M, accent ?? '0.48 0.54 0.56');
  p.y -= 18;

  // ---- Release to (the depot), with the customer's attention line ----
  const half = USABLE * 0.6;
  p.text(M, p.y, 'Release to', 8, { color: MUTED, bold: true });
  p.y -= 13;
  for (const line of wrap(doc.depotName, half, 11, true)) {
    p.text(M, p.y, line, 11, { bold: true });
    p.y -= 13;
  }
  if (doc.depotAttention) {
    for (const line of wrap(`Attention: ${doc.depotAttention}`, half, 9)) {
      p.text(M, p.y, line, 9, { color: MUTED });
      p.y -= 12;
    }
  }
  p.y -= 6;

  const statement =
    'Please release the product below, against the release orders (S-ORD) shown, onto the vehicle and driver named on this note.';
  for (const line of wrap(statement, USABLE, 9.5)) {
    p.text(M, p.y, line, 9.5);
    p.y -= 12;
  }
  p.y -= 8;

  // ---- Lines ----
  const colProduct = M + 26;
  const colSord = M + 270;
  const header = () => {
    p.rect(M, p.y - 5, USABLE, 18, tint);
    p.text(M + 6, p.y, 'No.', 8.5, { bold: true, color: accent ?? MUTED });
    p.text(colProduct, p.y, 'Product', 8.5, { bold: true, color: accent ?? MUTED });
    p.text(colSord, p.y, 'S-ORD number', 8.5, { bold: true, color: accent ?? MUTED });
    p.right(W - M - 6, p.y, 'Quantity', 8.5, { bold: true, color: accent ?? MUTED });
    p.y -= 20;
  };
  header();
  for (const line of doc.lines) {
    const product = wrap(line.description, colSord - colProduct - 10, 10);
    const rowHeight = Math.max(product.length * 12, 12) + 6;
    if (p.ensure(rowHeight + 4)) header();
    p.text(M + 6, p.y, String(line.lineNo), 10, { color: MUTED });
    product.forEach((text, i) => p.text(colProduct, p.y - i * 12, text, 10));
    p.text(
      colSord,
      p.y,
      fitText(line.sOrdNumber.trim() || '(to be added)', W - M - 110 - colSord, 10),
      10,
      { bold: true },
    );
    p.right(W - M - 6, p.y, `${formatAmount(line.quantity, 3, 0)} ${line.unitLabel}`, 10);
    p.y -= rowHeight;
    p.line(M, p.y + 8, W - M, '0.88 0.9 0.91', 0.4);
  }
  p.y -= 14;

  // ---- Vehicle and driver ----
  const facts: [string, string][] = [
    ['Truck registration', doc.truckReg],
    ['Trailer registration', doc.trailerReg ?? '-'],
    ['Transporter', doc.transporterName ?? '-'],
    ['Driver', doc.driverName],
    ['Driver ID number', doc.driverIdNumber ?? '-'],
    ['Driver phone', doc.driverPhone ?? '-'],
  ];
  p.ensure(110);
  p.rect(M, p.y - 78, USABLE, 84, tint);
  p.rect(M, p.y - 78, 4, 84, accent ?? INK);
  p.text(M + 16, p.y - 12, 'Vehicle and driver', 8.5, { bold: true, color: accent ?? MUTED });
  const colW = (USABLE - 32) / 3;
  facts.forEach(([label, value], index) => {
    const x = M + 16 + (index % 3) * colW;
    const y = p.y - 32 - Math.floor(index / 3) * 28;
    p.text(x, y, label, 8, { color: MUTED });
    p.text(x, y - 12, fitText(value, colW - 8, 10.5), 10.5, { bold: true });
  });
  p.y -= 98;

  // ---- Notes ----
  if (doc.notes) {
    const noteLines = wrap(doc.notes, USABLE, 9.5);
    p.ensure(20 + noteLines.length * 12);
    p.text(M, p.y, 'Notes', 8.5, { bold: true, color: accent ?? MUTED });
    p.y -= 13;
    for (const text of noteLines) {
      p.text(M, p.y, text, 9.5);
      p.y -= 12;
    }
    p.y -= 8;
  }
  if (doc.status === 'VOIDED' && doc.voidReason) {
    const reason = wrap(doc.voidReason, USABLE, 9.5);
    p.ensure(20 + reason.length * 12);
    p.text(M, p.y, 'Reason voided', 8.5, { bold: true, color: '0.7 0.1 0.1' });
    p.y -= 13;
    for (const text of reason) {
      p.text(M, p.y, text, 9.5);
      p.y -= 12;
    }
    p.y -= 8;
  }

  // ---- Authorisation: signature lines, contacts and the stamp, kept together on one page ----
  // One signer gets a wide line; two or more sit two per row, leaving room for the stamp on the right.
  const entries = [
    {
      pic: signature,
      signer: doc.authority?.signatory ?? null,
      draftName: doc.signatoryName ?? '',
      has: true,
    },
    {
      pic: signature2,
      signer: doc.authority?.signatory2 ?? null,
      draftName: doc.signatory2Name ?? '',
      has: Boolean(doc.authority?.signatory2 ?? doc.signatory2Id),
    },
    {
      pic: signature3,
      signer: doc.authority?.signatory3 ?? null,
      draftName: doc.signatory3Name ?? '',
      has: Boolean(doc.authority?.signatory3 ?? doc.signatory3Id),
    },
    {
      pic: signature4,
      signer: doc.authority?.signatory4 ?? null,
      draftName: doc.signatory4Name ?? '',
      has: Boolean(doc.authority?.signatory4 ?? doc.signatory4Id),
    },
  ].filter((entry) => entry.has);
  const many = entries.length > 1;
  const signH = many ? 36 : SIGN_H;
  const lineW = many ? 150 : 210;
  // Rows are tight (picture, line, name, title, contact), and the last one needs no trailing gap, so
  // four signers, the stamp and a full board band still fit on one page.
  const rowHeight = signH + 50;
  const rows = Math.ceil(entries.length / 2);
  const block = Math.max(
    entries.length > 1 ? rowHeight * (rows - 1) + signH + 44 : signH + 74,
    STAMP_BOX + 24,
  );
  p.ensure(block + 12);
  p.y -= 8;
  p.text(M, p.y + 2, 'Authorised by', 8.5, { bold: true, color: accent ?? MUTED });
  const slots = entries.map((entry, index) => ({
    ...entry,
    x: M + (index % 2) * (lineW + 18),
    baseY: p.y - signH - 6 - Math.floor(index / 2) * rowHeight,
  }));
  for (const slot of slots) {
    const sx = slot.x;
    const baseY = slot.baseY;
    if (slot.pic) {
      const size = fit(slot.pic, Math.min(SIGN_W, lineW), signH);
      p.image(slot.pic.name, sx + 4, baseY + 2, size.w, size.h);
    } else if (doc.status === 'DRAFT' && doc.signMode === 'STORED') {
      p.text(sx + 4, baseY + signH / 2 - 4, 'Signature added when issued', 8, { color: MUTED });
    }
    p.line(sx, baseY, sx + lineW, '0.3 0.34 0.36', 0.7);
    const signerName = slot.signer?.name ?? slot.draftName;
    p.text(sx, baseY - 12, signerName || 'Name and signature', 9, {
      bold: Boolean(signerName),
      color: signerName ? INK : MUTED,
    });
    if (slot.signer?.title) p.text(sx, baseY - 24, slot.signer.title, 8.5, { color: MUTED });
    const contactLabel = many ? 'Contact: ' : 'Authorised signatory contact: ';
    if (slot.signer?.contactNumber) {
      p.text(sx, baseY - 36, `${contactLabel}${slot.signer.contactNumber}`, 8.5, { color: MUTED });
    } else if (doc.signMode === 'HAND') {
      p.text(sx, baseY - 36, contactLabel, 8.5, { color: MUTED });
      p.line(sx + width(contactLabel, 8.5) + 2, baseY - 38, sx + lineW, '0.3 0.34 0.36', 0.5);
    }
  }
  // The stamp sits on the right, in the space the page keeps for it.
  const stampX = W - M - STAMP_BOX;
  if (stamp) {
    const size = fit(stamp, STAMP_BOX, STAMP_BOX);
    p.image(
      stamp.name,
      stampX + (STAMP_BOX - size.w) / 2,
      p.y - STAMP_BOX + 8 + (STAMP_BOX - size.h) / 2,
      size.w,
      size.h,
    );
  } else if (doc.applyStamp && doc.status === 'DRAFT') {
    p.box(stampX, p.y - STAMP_BOX + 8, STAMP_BOX, STAMP_BOX);
    const midY = p.y - STAMP_BOX / 2 + 4;
    p.text(stampX + 22, midY + 5, 'Stamp added', 8, { color: MUTED });
    p.text(stampX + 22, midY - 7, 'when issued', 8, { color: MUTED });
  }
  p.y -= block + (many ? 12 : 0);

  const closing = lh?.footer ? wrap(lh.footer, USABLE, 8) : [];
  if (closing.length) {
    p.ensure(closing.length * 11 + 16);
    p.line(M, p.y, W - M, '0.85 0.88 0.89');
    p.y -= 12;
    for (const text of closing) {
      p.text(M, p.y, text, 8);
      p.y -= 11;
    }
  }

  // ---- Board members, a footer band like the letterhead's ----
  const board = doc.showLetterhead ? doc.boardMembers.filter((member) => member.name.trim()) : [];
  if (board.length) {
    const cols = 3;
    const colWidth = USABLE / cols;
    const rows = Math.ceil(board.length / cols);
    const bandHeight = 22 + rows * 24;
    p.ensure(bandHeight + 8);
    p.y -= 8;
    p.rect(M, p.y - bandHeight + 12, USABLE, bandHeight, '0.9 0.91 0.92');
    p.text(M + 8, p.y - 2, 'Board members', 8, { bold: true, color: MUTED });
    board.forEach((member, index) => {
      const x = M + 8 + (index % cols) * colWidth;
      const y = p.y - 17 - Math.floor(index / cols) * 24;
      const label = member.role ? `${member.name} (${member.role})` : member.name;
      p.text(x, y, fitText(label, colWidth - 12, 8.5), 8.5, { bold: true });
      if (member.email)
        p.text(x, y - 11, fitText(member.email, colWidth - 12, 8), 8, { color: MUTED });
    });
    p.y -= bandHeight;
  }

  return assemble(p.pages, doc.docNumber ?? 'Release note', pictures);
}

function assemble(
  pages: readonly (readonly string[])[],
  titleText: string,
  pictures: readonly Picture[],
): Buffer {
  const count = pages.length;
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'latin1'),
    Buffer.alloc(0),
    Buffer.from(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      'latin1',
    ),
    Buffer.from(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
      'latin1',
    ),
  ];
  // Pictures follow the two fonts, so the first is object 5.
  const xobjects = pictures.map((pic, index) => {
    objects.push(
      Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width ${pic.width} /Height ${pic.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pic.data.length} >>\nstream\n`,
          'latin1',
        ),
        pic.data,
        Buffer.from('\nendstream', 'latin1'),
      ]),
    );
    return `/${pic.name} ${5 + index} 0 R`;
  });
  const refs: string[] = [];
  pages.forEach((ops, index) => {
    const pageObject = objects.length + 1;
    refs.push(`${pageObject} 0 R`);
    const footer = inDocumentLanguage(`Page ${index + 1} of ${count}`);
    const { content, fonts } = pdfPage(
      [
        ...ops,
        `0.85 0.88 0.89 RG 0.5 w ${M} ${M - 8} m ${W - M} ${M - 8} l S`,
        `BT /F1 8 Tf ${MUTED} rg ${round(W - M - width(footer, 8))} ${M - 18} Td (${pdfText(footer)}) Tj ET`,
        `BT /F1 8 Tf ${MUTED} rg ${M} ${M - 18} Td (${pdfText(fitText(titleText, 300, 8))}) Tj ET`,
      ].join('\n'),
    );
    objects.push(
      Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R${fonts} >>${xobjects.length ? ` /XObject << ${xobjects.join(' ')} >>` : ''} >> /Contents ${pageObject + 1} 0 R >>`,
        'latin1',
      ),
      Buffer.concat([
        Buffer.from(`<< /Length ${content.length} >>\nstream\n`, 'latin1'),
        content,
        Buffer.from('\nendstream', 'latin1'),
      ]),
    );
  });
  objects[1] = Buffer.from(
    `<< /Type /Pages /Kids [${refs.join(' ')}] /Count ${count} >>`,
    'latin1',
  );

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  const offsets = [0];
  let position = parts[0]!.length;
  objects.forEach((object, index) => {
    offsets.push(position);
    const chunk = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`, 'latin1'),
      object,
      Buffer.from('\nendobj\n', 'latin1'),
    ]);
    parts.push(chunk);
    position += chunk.length;
  });
  const xref = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i < offsets.length; i += 1) {
    xref.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  xref.push(
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(position),
    '%%EOF',
  );
  parts.push(Buffer.from(`${xref.join('\n')}\n`, 'latin1'));
  return Buffer.concat(parts);
}
