/** File-type words are acronyms: "Pdf downloaded" reads "PDF downloaded". One small map, used by the Activity log. */
const FILE_TYPE_WORDS: Readonly<Record<string, string>> = {
  pdf: 'PDF',
  csv: 'CSV',
  xlsx: 'XLSX',
  docx: 'DOCX',
  zip: 'ZIP',
  json: 'JSON',
};

/** Upper-cases a file-type word when it is the first word of the label; anything else is untouched. */
export function upperFileTypeFirstWord(label: string): string {
  const match = /^(\s*)([A-Za-z]+)(?=\b)/.exec(label);
  if (!match) return label;
  const upper = FILE_TYPE_WORDS[(match[2] ?? '').toLowerCase()];
  return upper ? `${match[1]}${upper}${label.slice(match[0].length)}` : label;
}
