import { describe, expect, it } from 'vitest';
import { friendlyAction } from './audit-row-text';
import { upperFileTypeFirstWord } from './file-type-words';

describe('file-type words in the Activity log', () => {
  it.each(['pdf', 'csv', 'xlsx', 'docx', 'zip', 'json'])(
    'upper-cases %s as the first word',
    (word) => {
      const label = `${word.charAt(0).toUpperCase()}${word.slice(1)} downloaded`;
      expect(upperFileTypeFirstWord(label)).toBe(`${word.toUpperCase()} downloaded`);
      expect(upperFileTypeFirstWord(`${word} downloaded`)).toBe(`${word.toUpperCase()} downloaded`);
    },
  );
  it('leaves other labels and later words alone', () => {
    expect(upperFileTypeFirstWord('Invoice pdf downloaded')).toBe('Invoice pdf downloaded');
    expect(upperFileTypeFirstWord('Pdfs saved')).toBe('Pdfs saved');
    expect(upperFileTypeFirstWord('Payment recorded')).toBe('Payment recorded');
    expect(upperFileTypeFirstWord('')).toBe('');
  });
  it('is applied to the label the log shows', () => {
    expect(friendlyAction('Pdf downloaded')).toBe('PDF downloaded');
    expect(friendlyAction('Csv exported')).toBe('CSV exported');
    expect(friendlyAction('Save expenses')).toBe('Saved expenses');
  });
});
