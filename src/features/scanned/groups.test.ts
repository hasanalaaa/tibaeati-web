import { groupPieces, modeForKinds, type PieceInfo } from './groups';

const A4 = { widthMM: 210, heightMM: 297 };
const piece = (key: string, page: number, cx: number, cy: number): PieceInfo => ({
  key,
  page,
  rect: { cx, cy, width: 85.6, height: 53.98, angle: 0 },
});

describe('groupPieces', () => {
  const pieces = [
    piece('a', 0, 55, 40),
    piece('b', 0, 155, 40),
    piece('c', 1, 56, 41), // under b once the card is turned sideways
    piece('d', 1, 154, 39), // under a
    piece('e', 1, 100, 250), // extra back with no front
    piece('f', 2, 100, 100), // odd last page
  ];

  it('keeps every piece on its own without pairing', () => {
    expect(groupPieces(pieces, [A4, A4, A4], 'none').map((g) => g.front)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
    ]);
  });

  it('pairs each front with the back at its mirrored spot and keeps leftovers', () => {
    expect(groupPieces(pieces, [A4, A4, A4], 'sideways')).toEqual([
      { key: 'a+d', front: 'a', back: 'd' },
      { key: 'b+c', front: 'b', back: 'c' },
      { key: 'e', front: 'e' },
      { key: 'f', front: 'f' },
    ]);
  });

  it('mirrors up and down when cards were turned top over bottom', () => {
    const flipped = [piece('a', 0, 55, 40), piece('b', 1, 56, 257)];
    expect(groupPieces(flipped, [A4, A4], 'upDown')).toEqual([
      { key: 'a+b', front: 'a', back: 'b' },
    ]);
  });
});

describe('modeForKinds', () => {
  it('picks the mode that prints the kinds', () => {
    expect(modeForKinds(['unified', 'unified'])).toBe('unifiedOnly');
    expect(modeForKinds(['housing'])).toBe('housingOnly');
    expect(modeForKinds(['unified', 'housing'])).toBe('mixed');
  });
});
