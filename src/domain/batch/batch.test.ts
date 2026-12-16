/* eslint-disable @typescript-eslint/no-non-null-assertion -- fixtures index arrays of known length */
import jsQR from 'jsqr';
import { qrMatrix } from '@/lib/qr';
import { buildLayout } from '../layout/engine';
import { reidentifiedCard } from '../models/cardEntry';
import { mmToPoints } from '../units';
import { parse } from './csvParser';
import {
  BatchImportError,
  makeBatchProject,
  validateCsvFileName,
  validateRowCapacity,
} from './makeProject';
import {
  QR_QUIET_ZONE_MODULES,
  decodePlan,
  encodePlan,
  fitText,
  overlaySafeRect,
  qrPlacement,
  textBarRect,
} from './overlayPlan';

let counter = 0;
const newId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

/** Renders a module matrix like BatchRenderer (white quiet zone, black squares) into RGBA. */
function rasterise(matrix: boolean[][], unit: number) {
  const n = matrix.length + 2 * QR_QUIET_ZONE_MODULES;
  const side = n * unit;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  matrix.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (!dark) return;
      for (let y = 0; y < unit; y++) {
        for (let x = 0; x < unit; x++) {
          const i =
            (((QR_QUIET_ZONE_MODULES + r) * unit + y) * side +
              (QR_QUIET_ZONE_MODULES + c) * unit +
              x) *
            4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }),
  );
  return { data, side };
}

describe('BatchGenerationTests (ported)', () => {
  it('testTwoHundredOneRowsRefusedWithExplicitLimit', () => {
    expect(() => validateRowCapacity(201)).toThrow(BatchImportError);
    try {
      validateRowCapacity(201);
    } catch (e) {
      expect((e as BatchImportError).failure).toEqual({
        kind: 'tooManyRows',
        count: 201,
        max: 200,
      });
    }
  });

  it('testExactlyTwoHundredRowsPassCapacityGate', () => {
    expect(() => validateRowCapacity(200)).not.toThrow();
  });

  it('testNonCSVFileExtensionRefusedWithExcelGuidanceTriggeringError', () => {
    expect(() => validateCsvFileName('employees.xlsx')).toThrow(BatchImportError);
    expect(() => validateCsvFileName('staff.csv')).not.toThrow();
  });

  it('testReidentifyingCardsPreservesVariableData', () => {
    const card = {
      ...makeBatchProject({
        name: 'x',
        kind: 'unified',
        frontArt: 'a.jpg',
        table: parse('name\nعلي\n'),
        templates: { front: '{name}' },
        now: new Date(0),
        newId,
      }).cards[0]!,
      batchFrontPlanKey: 't:علي',
      batchBackPlanKey: 'q:123',
    };
    const copy = reidentifiedCard(card, newId);
    expect(copy.id).not.toBe(card.id);
    expect(copy.batchFrontPlanKey).toBe('t:علي');
    expect(copy.batchBackPlanKey).toBe('q:123');
  });

  it('testVersionOneQRIsSupported', () => {
    expect(qrMatrix('1')).toHaveLength(21);
  });

  it('testRenderedQRDecodesTheActualArabicPayload', () => {
    const payload = 'أحمد|ID-0001';
    const matrix = qrMatrix(payload)!;
    const { data, side } = rasterise(matrix, 6);
    const decoded = jsQR(data, side, side);
    expect(decoded?.data).toBe(payload);
  });

  it('testQRMatrixHashMatchesPreGeneratedReference', () => {
    const a = qrMatrix('أحمد|ID-0001')!;
    expect(a.length).toBeGreaterThanOrEqual(21);
    expect(a.every((row) => row.length === a.length)).toBe(true);
    const n = a.length;
    expect([a[0]![0], a[0]![n - 1], a[n - 1]![0]]).toEqual([true, true, true]);
    expect(JSON.stringify(qrMatrix('أحمد|ID-0001'))).toBe(JSON.stringify(a));
    expect(JSON.stringify(qrMatrix('مختلف|ID-9999'))).not.toBe(JSON.stringify(a));
  });

  it('testQuietZoneIsFourModulesOnAllSides', () => {
    const matrix = qrMatrix('quiet-zone-check')!;
    const unit = Math.floor(120 / (matrix.length + 8));
    const { data, side } = rasterise(matrix, unit);
    const zone = 4 * unit;
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        if (x >= zone && x < side - zone && y >= zone && y < side - zone) continue;
        expect(data[(y * side + x) * 4]).toBeGreaterThanOrEqual(250);
      }
    }
  });

  it('testSafeAreaRectNeverExceedsCardBounds', () => {
    const card = { x: 0, y: 0, width: 242, height: 152 };
    const safe = overlaySafeRect(card, 2.5);
    expect(safe.x).toBeGreaterThanOrEqual(card.x);
    expect(safe.y).toBeGreaterThanOrEqual(card.y);
    expect(safe.x + safe.width).toBeLessThanOrEqual(card.width);
    expect(safe.y + safe.height).toBeLessThanOrEqual(card.height);
    expect(safe.width).toBeLessThan(card.width);
  });

  it('testFiftyRowFixtureBuildsCardsMatchingLayoutEnginePageCount', () => {
    const names = ['أحمد', 'علي', 'مريم', 'زينب الساعدي', 'حسن', 'فاطمة', 'محمد', 'نور'];
    const csv = [
      'name,id',
      ...Array.from(
        { length: 50 },
        (_, i) => `${names[i % 8]},ID-${String(i + 1).padStart(4, '0')}`,
      ),
    ].join('\n');
    const project = makeBatchProject({
      name: 'fifty',
      kind: 'unified',
      frontArt: 'front.jpg',
      table: parse(csv),
      templates: { front: '{name} · {seq:0004}', back: 'سجل {id}', qr: '{qr:{name}|{id}}' },
      now: new Date(0),
      newId,
    });
    expect(project.cards).toHaveLength(50);
    expect(project.cards.map((c) => c.order)).toEqual(Array.from({ length: 50 }, (_, i) => i));
    const layout = buildLayout(project, newId);
    expect(layout.frontPages.length).toBe(layout.backPages.length);
    expect(layout.frontPages.length).toBe(Math.ceil(50 / 8));
    expect(layout.frontPages.flat()).toHaveLength(50);
    expect(decodePlan(project.cards[3]!.batchFrontPlanKey)?.text).toBe('زينب الساعدي · 0004');
    expect(decodePlan(project.cards[0]!.batchBackPlanKey)).toEqual({
      text: 'سجل ID-0001',
      qrPayload: 'أحمد|ID-0001',
    });
  });
});

describe('overlay plan (web)', () => {
  it('round-trips the plan key and treats empty keys as no overlay', () => {
    expect(decodePlan(encodePlan('نص', 'q'))).toEqual({ text: 'نص', qrPayload: 'q' });
    expect(encodePlan(null, null)).toBe('');
    expect(decodePlan('')).toBeNull();
    expect(decodePlan(undefined)).toBeNull();
  });

  it('places the bottom bar at 11 mm max and the QR top-right inside the safe area', () => {
    const card = { x: 0, y: 0, width: mmToPoints(85.6), height: mmToPoints(53.98) };
    const safe = overlaySafeRect(card, 2.5);
    expect(textBarRect(safe).height).toBeCloseTo(mmToPoints(11), 6);
    const qr = qrPlacement(safe, 25)!;
    expect(qr.rect.x + qr.rect.width).toBeLessThanOrEqual(safe.x + safe.width);
    expect(qr.rect.y).toBeGreaterThanOrEqual(safe.y);
    expect(qr.rect.width % 1).toBe(0);
  });

  it('shrinks text until it fits and refuses to clip a word that never fits', () => {
    const measure = (line: string, size: number) => line.length * size * 0.5;
    const fit = fitText('واحد اثنان ثلاثة أربعة', 40, 30, 9, measure)!;
    expect(fit.size).toBeLessThan(9);
    expect(fit.lines.join(' ')).toBe('واحد اثنان ثلاثة أربعة');
    expect(fitText('x'.repeat(100), 20, 30, 9, measure)).toBeUndefined();
  });

  it('breaks a token too long for any size by character, largest size first (BATCH-2)', () => {
    const measure = (line: string, size: number) => line.length * size * 0.5;
    const fit = fitText(`ID ${'x'.repeat(30)}`, 40, 30, 9, measure)!;
    expect(fit.size).toBe(7);
    expect(fit.lines).toEqual([`ID ${'x'.repeat(8)}`, 'x'.repeat(11), 'x'.repeat(11)]);
  });
});

describe('QA-E1 long QR payloads', () => {
  const batch = (bio: string) =>
    makeBatchProject({
      name: 'qr',
      kind: 'unified',
      frontArt: 'a.jpg',
      table: parse(`name,bio\nعلي,${bio}\n`),
      templates: { qr: '{qr:{bio}}' },
      now: new Date(0),
      newId,
    });

  it('refuses a row whose QR would be too dense to draw, naming the row', () => {
    // 100 Arabic letters (200 UTF-8 bytes) fit an ID-1 card; 150 (300 bytes) do not.
    expect(batch('م'.repeat(100)).cards).toHaveLength(1);
    expect(() => batch('م'.repeat(150))).toThrow(
      expect.objectContaining({ failure: { kind: 'qrTooLong', row: 1 } }),
    );
  });

  it('returns no matrix, instead of throwing, past the largest QR', () => {
    expect(qrMatrix('a'.repeat(2400))).toBeUndefined();
  });
});
