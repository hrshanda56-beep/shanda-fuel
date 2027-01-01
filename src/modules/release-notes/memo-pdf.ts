import { pdfText } from '../reporting/export-documents';
import { accentOf, readJpeg, round, width, wrap } from '../sales-documents/pdf';
import type { NoicMemo } from './memo-queries';
import type { ReleaseNoteLetterhead } from './queries';

/**
 * The NOIC memo as a portrait A4 letter: the company's logo and contact details, "Dear: NOIC
 * team" and a ruled table. It goes to an outside party, so it is always in English whatever
 * language the screen is in. Same hand-written PDF approach as the release note.
 */

const W = 595;
const H = 842;
const M = 36;
const INK = '0.05 0.05 0.05';
const LOGO_W = 220;
const LOGO_H = 110;
const SIZE = 9;

const COLUMNS = [
  { title: 'DATE', width: 60 },
  { title: 'SUPPLIER', width: 98 },
  { title: 'RELEASE REF', width: 82 },
  { title: 'FUEL TYPE', width: 70 },
  { title: 'CURRENT BALANCE', width: 66 },
  { title: 'QUANTITY REQUESTED', width: 74 },
  { title: 'LOCATION', width: 73 },
] as const;
/** Columns printed slanted, as on the paper memo: date, quantity requested and location. */
const SLANTED = new Set([0, 5, 6]);

/** "31/12/26", the way the memo writes its dates. */
export function memoDateText(iso: string): string {
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year?.slice(2)}`;
}

/** "380.000" becomes "380M3" and "12.500" becomes "12.5M3", without going through a float. */
export function cubicMetres(value: string): string {
  return `${value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')}M3`;
}

export function buildNoicMemoPdf(memo: NoicMemo & { letterhead: ReleaseNoteLetterhead }): Buffer {
  const lh = memo.letterhead;
  const accent = accentOf(lh.brandColour) ?? '0.1 0.35 0.15';
  const logo = readJpeg(lh.logoJpegBase64);
  const pages: string[][] = [];
  let ops: string[] = [];
  let y = 0;

  const text = (x: number, at: number, value: string, size: number, bold = false, lean = false) => {
    if (!value) return;
    const place = lean ? `1 0 0.21 1 ${round(x)} ${round(at)} Tm` : `${round(x)} ${round(at)} Td`;
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${INK} rg ${place} (${pdfText(value)}) Tj ET`);
  };
  const stroke = (x1: number, y1: number, x2: number, y2: number, color: string, weight: number) =>
    ops.push(`${color} RG ${weight} w ${round(x1)} ${round(y1)} m ${round(x2)} ${round(y2)} l S`);
  const newPage = () => {
    ops = [];
    pages.push(ops);
    y = H - M;
  };

  const cells = (values: readonly string[]) =>
    values.map((value, index) => wrap(value, COLUMNS[index]!.width - 10, SIZE, true));
  const row = (values: readonly string[], minimum: number, heading = false) => {
    const wrapped = cells(values);
    const height = Math.max(minimum, Math.max(...wrapped.map((lines) => lines.length)) * 13 + 14);
    let x = M;
    wrapped.forEach((lines, index) => {
      const column = COLUMNS[index]!;
      lines.forEach((line, at) =>
        text(x + 5, y - 15 - at * 13, line, SIZE, true, !heading && SLANTED.has(index)),
      );
      ops.push(
        `0.35 0.35 0.35 RG 0.7 w ${round(x)} ${round(y - height)} ${column.width} ${round(height)} re S`,
      );
      x += column.width;
    });
    y -= height;
  };
  const heading = () =>
    row(
      COLUMNS.map((column) => column.title),
      40,
      true,
    );

  newPage();

  // ---- Letterhead: logo on the left, a divider, contact details on the right ----
  const top = y;
  let logoBottom = top - 20;
  if (logo) {
    const scale = Math.min(LOGO_W / logo.width, LOGO_H / logo.height);
    const w = logo.width * scale;
    const h = logo.height * scale;
    ops.push(`q ${round(w)} 0 0 ${round(h)} ${M} ${round(top - h)} cm /Im1 Do Q`);
    logoBottom = top - h;
  } else {
    wrap(lh.displayName, LOGO_W, 18, true).forEach((line, index) => {
      text(M, top - 30 - index * 22, line, 18, true);
      logoBottom = top - 36 - index * 22;
    });
  }
  const contactX = M + LOGO_W + 30;
  let contactY = top - 16;
  const contacts = [
    lh.address ?? '',
    lh.phone ? `Tel: ${lh.phone}` : '',
    lh.email ?? '',
    lh.tin ? `TIN: ${lh.tin}` : '',
    lh.registrationNumber ? `Company reg. no.: ${lh.registrationNumber}` : '',
    lh.taxNumber ? `${lh.taxLabel}: ${lh.taxNumber}` : '',
  ];
  for (const contact of contacts.filter(Boolean)) {
    for (const line of wrap(contact, W - M - contactX, 9.5)) {
      text(contactX, contactY, line, 9.5);
      contactY -= 13;
    }
    contactY -= 5;
  }
  const bottom = Math.min(logoBottom, contactY) - 8;
  stroke(contactX - 14, top - 4, contactX - 14, bottom + 10, accent, 0.9);
  stroke(M, bottom, W - M, bottom, accent, 1.6);
  y = bottom - 34;

  if (memo.status === 'CANCELLED') {
    ops.push(`BT /F2 12 Tf 0.7 0.1 0.1 rg ${W - M - 80} ${round(y)} Td (CANCELLED) Tj ET`);
  }
  text(M, y, `DEAR : ${memo.attention.toUpperCase()}`, 11, true);
  y -= 16;

  heading();
  for (const line of memo.lines) {
    const values = [
      memoDateText(line.lineDate),
      line.supplierName.toUpperCase(),
      line.releaseRef,
      line.fuelType.toUpperCase(),
      cubicMetres(line.currentBalanceM3),
      cubicMetres(line.quantityM3),
      line.location.toUpperCase(),
    ];
    const needed = Math.max(46, Math.max(...cells(values).map((c) => c.length)) * 13 + 14);
    if (y - needed < M) {
      newPage();
      heading();
    }
    row(values, 46);
  }

  return assemble(pages, logo);
}

function assemble(
  pages: readonly (readonly string[])[],
  logo: ReturnType<typeof readJpeg>,
): Buffer {
  const font = (name: string) =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const stream = (head: string, data: Buffer) =>
    Buffer.concat([
      Buffer.from(`<< ${head}/Length ${data.length} >>\nstream\n`, 'latin1'),
      data,
      Buffer.from('\nendstream', 'latin1'),
    ]);
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'latin1'),
    Buffer.alloc(0),
    Buffer.from(font('Helvetica'), 'latin1'),
    Buffer.from(font('Helvetica-Bold'), 'latin1'),
  ];
  let xobject = '';
  if (logo) {
    objects.push(
      stream(
        `/Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode `,
        logo.data,
      ),
    );
    xobject = ` /XObject << /Im1 ${objects.length} 0 R >>`;
  }
  const refs: string[] = [];
  for (const ops of pages) {
    const page = objects.length + 1;
    refs.push(`${page} 0 R`);
    objects.push(
      Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobject} >> /Contents ${page + 1} 0 R >>`,
        'latin1',
      ),
      stream('', Buffer.from(ops.join('\n'), 'latin1')),
    );
  }
  objects[1] = Buffer.from(
    `<< /Type /Pages /Kids [${refs.join(' ')}] /Count ${pages.length} >>`,
    'latin1',
  );

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  const offsets: number[] = [];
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
  const xref = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(position),
    '%%EOF',
  ];
  parts.push(Buffer.from(`${xref.join('\n')}\n`, 'latin1'));
  return Buffer.concat(parts);
}
