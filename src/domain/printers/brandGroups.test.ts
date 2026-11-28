import { brandGroups } from './brandGroups';

const text = (id: string, brand: string): string => `${id} ${brand}`;

describe('brandGroups', () => {
  it('lists all 22 profiles grouped by brand when the query is empty', () => {
    const groups = brandGroups('', text, 'en');
    expect(groups.map((g) => g.brand)).toEqual([
      'brother',
      'canon',
      'hp',
      'epson',
      'xerox',
      'ricoh',
      'kyocera',
      'generic',
    ]);
    expect(groups.flatMap((g) => g.profiles)).toHaveLength(22);
  });

  it('filters case-insensitively and drops empty brands', () => {
    const groups = brandGroups('  PIXMA', text, 'en');
    expect(groups).toHaveLength(1);
    expect(groups[0]?.brand).toBe('canon');
    expect(groups[0]?.profiles).toEqual([
      'canonPixmaG3411',
      'canonPixmaGSeries',
      'canonPixmaTSSeries',
      'canonPixmaTRSeries',
    ]);
    expect(brandGroups('zzz', text, 'en')).toEqual([]);
  });
});
