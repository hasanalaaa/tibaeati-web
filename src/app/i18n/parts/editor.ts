/** Card editor (slice S3). Arabic wording from ProjectEditorViewModel.swift via docs/parity/S3-editor.md §5. */
const ar = {
  'editor.warnings.title': 'تنبيهات قبل التوليد',
  'editor.warn.missingFront': '{count} بطاقة بدون صورة أمامية',
  'editor.warn.missingBack': '{count} بطاقة بدون صورة خلفية',
  'editor.warn.oneSided': '{count} بطاقة ستخرج بوجه واحد فقط',
  'editor.warn.bigCalibration': 'معايرة الظهر كبيرة؛ نفّذ تجربة طباعة أولاً',
} as const;

const en: Record<keyof typeof ar, string> = {
  'editor.warnings.title': 'Warnings before generate',
  'editor.warn.missingFront': '{count} cards have no front image',
  'editor.warn.missingBack': '{count} cards have no back image',
  'editor.warn.oneSided': '{count} cards will print on one side only',
  'editor.warn.bigCalibration': 'The back calibration is large; run a test print first',
};

export { ar, en };
