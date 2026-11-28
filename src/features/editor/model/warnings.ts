import type { MessageKey } from '@/app/i18n';
import { cardHasAnyImage } from '@/domain/models/cardEntry';
import type { PrintProject } from '@/domain/models/printProject';
import { visibleCards } from './bulk';

export interface EditorWarning {
  readonly key: MessageKey;
  readonly count?: number;
}

/** ProjectEditorViewModel.warnings (the bleed warning is dropped: bleed is always 0 here). */
export function editorWarnings(project: PrintProject): EditorWarning[] {
  const cards = visibleCards(project);
  const missingFront = cards.filter((c) => c.frontImageFileName === undefined).length;
  const missingBack = cards.filter((c) => c.backImageFileName === undefined).length;
  const oneSided = cards.filter(
    (c) => (c.frontImageFileName === undefined) !== (c.backImageFileName === undefined),
  ).length;
  const out: EditorWarning[] = [];
  // Untouched drafts would warn about every empty slot; Swift also only warns once something is set.
  if (!cards.some(cardHasAnyImage)) return out;
  if (missingFront > 0) out.push({ key: 'editor.warn.missingFront', count: missingFront });
  if (missingBack > 0) out.push({ key: 'editor.warn.missingBack', count: missingBack });
  if (oneSided > 0) out.push({ key: 'editor.warn.oneSided', count: oneSided });
  const { backOffsetXMM, backOffsetYMM } = project.settings;
  if (Math.abs(backOffsetXMM) > 2 || Math.abs(backOffsetYMM) > 2) {
    out.push({ key: 'editor.warn.bigCalibration' });
  }
  return out;
}
