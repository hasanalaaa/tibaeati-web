import { prefixGraphemes } from './format';

/** OnboardingFlowViewModel steps, in order. */
export const ONBOARDING_STEPS = ['welcome', 'printer', 'calibrate'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** Next step; advancing past the last is a no-op. */
export const nextStep = (index: number): number => Math.min(index + 1, ONBOARDING_STEPS.length - 1);

/** Previous step; going back before the first is a no-op. */
export const previousStep = (index: number): number => Math.max(index - 1, 0);

/** The nickname field keeps the first 40 characters (graphemes, like Swift `prefix`). */
export const NICKNAME_MAX = 40;
export const clampNickname = (value: string): string => prefixGraphemes(value, NICKNAME_MAX);
