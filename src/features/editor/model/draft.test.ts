import { describe, expect, it } from 'vitest';
import { defaultPrinterState } from '@/domain/models/printerState';
import type { PrinterState } from '@/domain/models/printerState';
import type { PrintProject } from '@/domain/models/printProject';
import { applyStoredPrinter, createDraft, pendingCalibration } from './draft';

let n = 0;
const newId = () => `id-${String((n += 1))}`;

const printers = (xMM?: number): PrinterState => ({
  ...defaultPrinterState(),
  selectedProfileId: 'genericLaser',
  ...(xMM === undefined
    ? {}
    : { calibrationOverrides: { genericLaser: { xMM, yMM: -0.4, scaleX: 1, scaleY: 1 } } }),
});

/** A project saved before `appliedCalibration` existed. */
const legacy = (project: PrintProject): PrintProject => {
  const { appliedCalibration: _, ...settings } = project.settings;
  return { ...project, settings };
};

const offsets = (p: PrintProject) => [p.settings.backOffsetXMM, p.settings.backOffsetYMM];

describe('applyStoredPrinter', () => {
  const saved = createDraft('unifiedOnly', printers(), new Date(0), newId);

  it('carries a calibration measured after the project was saved into it', () => {
    const opened = applyStoredPrinter(saved, printers(0.8));
    expect(offsets(opened)).toEqual([0.8, -0.4]);
    expect(pendingCalibration(opened, printers(0.8))).toBeUndefined();
  });

  it('does the same for a project saved before the stamp existed', () => {
    expect(offsets(applyStoredPrinter(legacy(saved), printers(0.8)))).toEqual([0.8, -0.4]);
  });

  it('keeps hand-edited offsets and offers the new calibration instead', () => {
    const edited = { ...saved, settings: { ...saved.settings, backOffsetXMM: 2 } };
    const opened = applyStoredPrinter(edited, printers(0.8));
    expect(opened.settings.backOffsetXMM).toBe(2);
    expect(pendingCalibration(opened, printers(0.8))?.measured?.x).toBe(0.8);
    expect(offsets(applyStoredPrinter(opened, printers(0.8), true))).toEqual([0.8, -0.4]);
  });

  it('offers nothing when a legacy project already holds the measured values', () => {
    const measured = createDraft('unifiedOnly', printers(0.8), new Date(0), newId);
    expect(pendingCalibration(legacy(measured), printers(0.8))).toBeUndefined();
  });
});
