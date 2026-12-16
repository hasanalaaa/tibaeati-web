import { buildLayout } from '../layout/engine';
import { applyMarginPreset, defaultProjectSettings } from '../models/projectSettings';
import { pointsToMM } from '../units';
import { card, makeProject } from '../testFixtures';
import type { CardEntry } from '../models/cardEntry';
import type { PrintProject } from '../models/printProject';
import type { CardKind } from '../templates';
import { inspectPreflight, type ImageFacts } from './preflight';
import {
  PREFLIGHT_SEVERITY_RANK,
  blockingIssues,
  canExport,
  preflightHeadline,
  warningIssues,
  type PreflightReport,
} from './types';

// Swift stores one 64 × 40 grey image and points every card side at it.
const IMAGE = 'stored.jpg';
const images = new Map<string, ImageFacts>([
  [IMAGE, { pixelWidth: 64, pixelHeight: 40, lowGrade: false }],
]);
const inspect = (project: PrintProject): PreflightReport =>
  inspectPreflight(project, { images, now: new Date(0) });
const side = (name: string | null): string | null => (name === null ? null : IMAGE);
const sideCard = (
  kind: CardKind,
  order: number,
  front: string | null = null,
  back: string | null = null,
) => card(kind, order, side(front), side(back));
const ids = (report: PreflightReport): Set<string> => new Set(report.issues.map((i) => i.id));

describe('PreflightRuleTests', () => {
  it('testEmptyProjectProducesBlockingNoImagesIssue', () => {
    const report = inspect(makeProject('unifiedOnly', [], defaultProjectSettings(), 'فارغ'));
    expect(canExport(report)).toBe(false);
    expect(blockingIssues(report).map((i) => i.id)).toEqual(['no-images']);
  });

  it('testCardsWithoutAnyImageAreStillBlocking', () => {
    const project = makeProject('housingOnly', [sideCard('housing', 0)], defaultProjectSettings());
    const report = inspect(project);
    expect(ids(report).has('no-images')).toBe(true);
    expect(canExport(report)).toBe(false);
  });

  it('testHealthyCompleteProjectIsExportableWithExactRegistration', () => {
    const cards = [0, 1, 2, 3].map((o) => sideCard('unified', o, `f${o}.jpg`, `b${o}.jpg`));
    const settings = {
      ...applyMarginPreset(defaultProjectSettings(), 'balanced'),
      backOffsetXMM: 1.2,
      backScaleY: 1.002,
    };
    const report = inspect(makeProject('unifiedOnly', cards, settings, 'سليم'));
    expect(canExport(report)).toBe(true);
    const issueIds = ids(report);
    expect(issueIds.has('registration-exact')).toBe(true);
    expect(issueIds.has('template-locked-unified')).toBe(true);
    expect(issueIds.has('calibration-applied')).toBe(true);
    expect(blockingIssues(report)).toEqual([]);
  });

  it('testMixedModeAddsSequenceInformationRule', () => {
    const cards = [
      ...[0, 1].map((o) => sideCard('unified', o, 'f.jpg', 'b.jpg')),
      ...[0, 1].map((o) => sideCard('housing', o, 'fh.jpg', 'bh.jpg')),
    ];
    const report = inspect(makeProject('mixed', cards, defaultProjectSettings(), 'كلاهما'));
    expect(ids(report).has('mixed-export-sequence')).toBe(true);
    expect(canExport(report)).toBe(true);
  });

  it('testDefaultCalibrationTriggersCalibrationNeededWarning', () => {
    const cards = [0, 1].map((o) => sideCard('unified', o, 'f.jpg', 'b.jpg'));
    const report = inspect(makeProject('unifiedOnly', cards, defaultProjectSettings()));
    expect(ids(report).has('calibration-needed')).toBe(true);
    expect(warningIssues(report).some((i) => i.id === 'calibration-needed')).toBe(true);
    expect(canExport(report)).toBe(true);
  });

  it('testOneSidedCardProducesWarningButNotBlock', () => {
    const cards = [
      sideCard('unified', 0, 'front.jpg', null),
      sideCard('unified', 1, 'front2.jpg', 'back2.jpg'),
    ];
    const report = inspect(makeProject('unifiedOnly', cards, defaultProjectSettings()));
    expect(canExport(report)).toBe(true);
    const warning = warningIssues(report).find((i) => i.id === 'one-sided');
    expect(warning).toBeDefined();
    // Swift checks the rendered detail contains "1"; the count parameter is that number.
    expect(warning?.detail).toEqual({ key: 'preflight.oneSided.detail', params: { count: 1 } });
  });

  it('testSeverityOrderingAndSorting', () => {
    expect(PREFLIGHT_SEVERITY_RANK.blocking).toBeGreaterThan(PREFLIGHT_SEVERITY_RANK.warning);
    expect(PREFLIGHT_SEVERITY_RANK.warning).toBeGreaterThan(PREFLIGHT_SEVERITY_RANK.information);
    const cards = [sideCard('unified', 0, 'f.jpg', null), sideCard('unified', 1, null, 'b.jpg')];
    const report = inspect(makeProject('unifiedOnly', cards, defaultProjectSettings()));
    const ranks = report.issues.map((i) => PREFLIGHT_SEVERITY_RANK[i.severity]);
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
  });

  it('testHeadlineReflectsState', () => {
    expect(preflightHeadline(inspect(makeProject('unifiedOnly')))).toEqual({
      key: 'preflight.headline.blocking',
    });
    const cards = [0, 1].map((o) => sideCard('unified', o, 'f.jpg', 'b.jpg'));
    const healthy = inspect(makeProject('unifiedOnly', cards, defaultProjectSettings(), 'y'));
    expect(preflightHeadline(healthy)).toEqual({ key: 'preflight.headline.warnings' });
  });

  it('C6: with no measured margins, warns when a back card runs past the sheet edge', () => {
    const cards = [0, 1, 2, 3].map((o) => sideCard('unified', o, `f${o}.jpg`, `b${o}.jpg`));
    const base = applyMarginPreset(defaultProjectSettings(), 'balanced');
    expect(ids(inspect(makeProject('unifiedOnly', cards, base))).has('off-sheet')).toBe(false);
    // The worst calibration the app allows: +15 mm and +3 % on the back.
    const pushed = { ...base, backOffsetXMM: 15, backScaleX: 1.03, backScaleY: 1.03 };
    expect(ids(inspect(makeProject('unifiedOnly', cards, pushed))).has('off-sheet')).toBe(true);
  });

  it("warns when a card reaches into the printer's measured unprintable margin (PRN-AREA)", () => {
    const cards = [0, 1, 2, 3].map((o) => sideCard('unified', o, `f${o}.jpg`, `b${o}.jpg`));
    const settings = applyMarginPreset(defaultProjectSettings(), 'balanced');
    const project = makeProject('unifiedOnly', cards, settings);
    const run = (leftMM: number) =>
      ids(
        inspectPreflight(project, {
          images,
          now: new Date(0),
          printableMarginsMM: { topMM: 0, rightMM: 0, bottomMM: 0, leftMM },
        }),
      ).has('printable-area');
    expect(ids(inspect(project)).has('printable-area')).toBe(false);
    expect(run(0)).toBe(false);
    const firstCardLeftMM = Math.min(
      ...buildLayout(project)
        .frontPages.flat()
        .map((s) => pointsToMM(s.rect.x)),
    );
    expect(run(firstCardLeftMM - 0.5)).toBe(false);
    expect(run(firstCardLeftMM + 0.5)).toBe(true);
  });

  it('N2: at 1200 dpi, 600 dpi artwork is not called low resolution', () => {
    // ID-1 at 600 dpi: 2022 × 1275 pixels.
    const at600 = new Map<string, ImageFacts>([
      ['a.png', { pixelWidth: 2022, pixelHeight: 1275, lowGrade: false }],
      ['b.png', { pixelWidth: 1011, pixelHeight: 638, lowGrade: false }],
    ]);
    const at = (exportDPI: number, file: string) => {
      const project = makeProject('unifiedOnly', [card('unified', 0, file, file)], {
        ...defaultProjectSettings(),
        exportDPI,
      });
      return ids(inspectPreflight(project, { images: at600, now: new Date(0) })).has(
        'low-resolution',
      );
    };
    expect(at(1200, 'a.png')).toBe(false);
    expect(at(600, 'a.png')).toBe(false);
    // 300 dpi artwork is still flagged when 600 or more is asked for.
    expect(at(1200, 'b.png')).toBe(true);
    expect(at(300, 'b.png')).toBe(false);
  });
});

describe('PRE-2 rules', () => {
  const facts = (w: number, h: number, digest?: string): ImageFacts => ({
    pixelWidth: w,
    pixelHeight: h,
    lowGrade: false,
    ...(digest ? { digest } : {}),
  });
  const run = (cards: CardEntry[], map: [string, ImageFacts][], safeAreaMM?: number) =>
    inspectPreflight(
      makeProject('unifiedOnly', cards, {
        ...defaultProjectSettings(),
        ...(safeAreaMM === undefined ? {} : { safeAreaMM }),
      }),
      { images: new Map(map), now: new Date(0) },
    );
  const find = (report: PreflightReport, id: string) => report.issues.find((i) => i.id === id);

  it('flags an image whose shape differs from the card, offering a turn when it helps', () => {
    const portrait = card('unified', 0, 'p.jpg', null);
    const square = card('unified', 1, 's.jpg', null);
    const report = run(
      [portrait, square],
      [
        ['p.jpg', facts(40, 64)],
        ['s.jpg', facts(50, 50)],
      ],
    );
    const aspect = find(report, 'aspect-mismatch');
    expect(aspect?.detail.params).toEqual({ count: 2 });
    expect(aspect?.fix).toEqual({
      kind: 'rotate',
      sides: [{ cardId: portrait.id, side: 'front' }],
    });
    const turned = run([{ ...portrait, frontQuarterTurns: 1 }], [['p.jpg', facts(40, 64)]]);
    expect(find(turned, 'aspect-mismatch')).toBeUndefined();
    expect(find(run([square], [['s.jpg', facts(50, 50)]]), 'aspect-mismatch')?.fix).toBeUndefined();
  });

  it('flags the same photo on both sides by content, not file name', () => {
    const c = card('unified', 0, 'a.jpg', 'b.jpg');
    const same = run(
      [c],
      [
        ['a.jpg', facts(64, 40, 'x')],
        ['b.jpg', facts(64, 40, 'x')],
      ],
    );
    expect(find(same, 'same-image-both-sides')?.fix).toEqual({
      kind: 'removeImage',
      sides: [{ cardId: c.id, side: 'back' }],
    });
    const different = run(
      [c],
      [
        ['a.jpg', facts(64, 40, 'x')],
        ['b.jpg', facts(64, 40, 'y')],
      ],
    );
    expect(find(different, 'same-image-both-sides')).toBeUndefined();
  });

  it('flags a pan that pulls the image edge near the cut, but not a zoom', () => {
    const base = card('unified', 0, 'a.jpg', null);
    const map: [string, ImageFacts][] = [['a.jpg', facts(64, 40)]];
    expect(find(run([base], map), 'near-cut')).toBeUndefined();
    const zoomed = { ...base, frontPlacement: { scale: 1.2, offsetX: 0, offsetY: 0 } };
    expect(find(run([zoomed], map), 'near-cut')).toBeUndefined();
    const panned = { ...base, frontPlacement: { scale: 1, offsetX: 0.05, offsetY: 0 } };
    expect(find(run([panned], map), 'near-cut')?.fix).toEqual({
      kind: 'resetPlacement',
      sides: [{ cardId: base.id, side: 'front' }],
    });
  });

  it('flags batch text or QR inside 2.5 mm of the cut line', () => {
    const c = { ...card('unified', 0, 'a.jpg', null), batchFrontPlanKey: 'k' };
    const map: [string, ImageFacts][] = [['a.jpg', facts(64, 40)]];
    expect(find(run([c], map, 1), 'overlay-near-cut')?.fix).toEqual({ kind: 'safeArea' });
    expect(find(run([c], map, 2.5), 'overlay-near-cut')).toBeUndefined();
  });
});
