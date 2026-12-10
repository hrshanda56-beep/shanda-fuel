import { describe, expect, it } from 'vitest';

import { SEARCH_LIMIT_PER_GROUP, SEARCH_MIN_CHARS, searchTerm } from './contracts';

describe('header search terms', () => {
  it('starts at two characters', () => {
    expect(SEARCH_MIN_CHARS).toBe(2);
    expect(searchTerm('a')).toBeNull();
    expect(searchTerm(' a ')).toBeNull();
    expect(searchTerm('ci')).toBe('ci');
    expect(searchTerm(undefined)).toBeNull();
  });

  it('collapses spaces and shows at most five per group', () => {
    expect(searchTerm('  city   council ')).toBe('city council');
    expect(SEARCH_LIMIT_PER_GROUP).toBe(5);
  });
});
