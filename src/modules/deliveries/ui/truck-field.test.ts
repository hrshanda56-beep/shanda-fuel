import { describe, expect, it } from 'vitest';
import { trucksToOffer } from './truck-field';

const trucks = [
  { registration: 'ABC 1 + XYZ 9', transporterName: 'GGT' },
  { registration: 'DEF 2', transporterName: 'Bafang' },
  { registration: 'GHI 3', transporterName: null },
];

describe('trucks offered on a delivery', () => {
  it('offers only the chosen transporter’s trucks, whatever the capitals', () => {
    expect(trucksToOffer(trucks, ' ggt ').map((option) => option.value)).toEqual(['ABC 1 + XYZ 9']);
  });

  it('offers every truck with its owner when none matches or nobody is chosen', () => {
    for (const carrier of ['', 'Grilbro']) {
      expect(trucksToOffer(trucks, carrier).map((option) => option.label)).toEqual([
        'ABC 1 + XYZ 9 · GGT',
        'DEF 2 · Bafang',
        'GHI 3',
      ]);
    }
  });
});
