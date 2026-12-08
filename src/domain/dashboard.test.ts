import {
  CALIBRATION_STALE_MS,
  calibrationStatus,
  printerDisplayName,
  resumeTarget,
} from './dashboard';
import { ONBOARDING_STEPS, clampNickname, nextStep, previousStep } from './onboarding';

const now = new Date('2026-11-28T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('HomeDashboardViewModelTests (ported; no autosave slot on the web)', () => {
  it('testNoProjectsAndNoAutosaveMeansEmptyResumeState', () => {
    expect(resumeTarget([])).toBeUndefined();
  });

  it('testSavedProjectBecomesResumeTargetWithTimestamp', () => {
    const saved = { id: 'a', name: 'بطاقات', updatedAt: ago(HOUR) };
    expect(resumeTarget([saved])).toEqual(saved);
  });

  it('the newest of several saved projects wins (autosave tests collapse into this)', () => {
    const older = { id: 'old', name: 'قديم', updatedAt: ago(2 * HOUR) };
    const newer = { id: 'new', name: 'الأحدث', updatedAt: ago(60_000) };
    expect(resumeTarget([older, newer])?.name).toBe('الأحدث');
    expect(resumeTarget([newer, older])?.name).toBe('الأحدث');
  });

  it('testMissingCalibrationIsNeutralNotStale', () => {
    expect(calibrationStatus(undefined, now)).toBe('none');
  });

  it('a measured built-in profile counts when the device has no calibration of its own', () => {
    expect(calibrationStatus(undefined, now, true)).toBe('profile');
    expect(
      calibrationStatus({ profileId: 'brotherDCPT720DW', date: ago(2 * DAY) }, now, true),
    ).toBe('fresh');
  });

  it('testRecentCalibrationIsFresh', () => {
    expect(calibrationStatus({ profileId: 'brotherDCPT720DW', date: ago(2 * DAY) }, now)).toBe(
      'fresh',
    );
  });

  it('testCalibrationBeyondThirtyDaysIsStale', () => {
    expect(calibrationStatus({ profileId: 'x', date: ago(31 * DAY) }, now)).toBe('stale');
  });

  it('testCalibrationJustInsideWindowIsStillFresh', () => {
    const inside = { profileId: 'x', date: ago(CALIBRATION_STALE_MS - 60_000) };
    expect(calibrationStatus(inside, now)).toBe('fresh');
    expect(calibrationStatus({ profileId: 'x', date: ago(CALIBRATION_STALE_MS) }, now)).toBe(
      'fresh',
    );
  });

  it('formats the active printer name with an optional nickname', () => {
    expect(printerDisplayName('  ', 'Brother')).toBe('Brother');
    expect(printerDisplayName(' طابعة المكتب ', 'Brother')).toBe('طابعة المكتب · Brother');
  });
});

describe('OnboardingFlowViewModelTests (ported, step machine)', () => {
  it('testFlowStartsAtWelcomeAndAdvancesThroughThreeSteps', () => {
    expect(ONBOARDING_STEPS[0]).toBe('welcome');
    expect(ONBOARDING_STEPS[nextStep(0)]).toBe('printer');
    expect(ONBOARDING_STEPS[nextStep(nextStep(0))]).toBe('calibrate');
    expect(nextStep(2)).toBe(2);
  });

  it('testBackNavigationReturnsToPreviousStep', () => {
    expect(previousStep(1)).toBe(0);
    expect(previousStep(0)).toBe(0);
  });

  it('keeps the first 40 characters of the nickname', () => {
    expect(clampNickname('ط'.repeat(45))).toBe('ط'.repeat(40));
    expect(clampNickname('مكتب')).toBe('مكتب');
  });
});
