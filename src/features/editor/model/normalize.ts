import { normalizeCards, normalizeSettings } from '@/domain/validation/normalize';
import type { PrintProject } from '@/domain/models/printProject';

/**
 * ProjectValidator.normalized for live editing: protected setting bounds, placement bounds,
 * card cap and per-kind `order`. The name is left alone so typing a space is not eaten;
 * the repository normalises it when saving.
 */
export const normalized = (project: PrintProject): PrintProject => ({
  ...project,
  settings: normalizeSettings(project.settings),
  cards: normalizeCards(project.cards),
});
