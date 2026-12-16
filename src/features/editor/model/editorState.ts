import { DEFAULT_SAFE_AREA_MM, MAXIMUM_CARDS_PER_PROJECT } from '@/domain/constants';
import type { PreflightFix } from '@/domain/preflight/types';
import { createCardEntry, normalizeQuarterTurns } from '@/domain/models/cardEntry';
import type { CardEntry } from '@/domain/models/cardEntry';
import { DEFAULT_PLACEMENT, normalizePlacement } from '@/domain/models/cardImagePlacement';
import type { CardImagePlacement } from '@/domain/models/cardImagePlacement';
import type { PrintProject } from '@/domain/models/printProject';
import type { PersonalPhoto } from '@/domain/models/personalPhoto';
import type { DocumentJob } from '@/domain/models/documentJob';
import { applyMarginPreset } from '@/domain/models/projectSettings';
import type {
  MarginPreset,
  PaperSizeOption,
  ProjectSettings,
} from '@/domain/models/projectSettings';
import { applyPrinterProfile } from '@/domain/printers/profiles';
import type { MeasuredCalibration, PrinterProfileId } from '@/domain/printers/profiles';
import { optimizeOutput } from '@/domain/printers/outputOptimization';
import { modeCardKinds } from '@/domain/modes';
import type { CardKind } from '@/domain/templates';
import { fillImages, imageOf, withImage, withSameBack } from './bulk';
import type { BulkTarget, ImportedImage, Side } from './bulk';
import { normalized } from './normalize';
import { suggestedPlacement } from './placementMath';

/** Undo steps kept for the whole project. */
export const HISTORY_LIMIT = 100;

export interface EditorState {
  readonly project: PrintProject;
  readonly past: readonly PrintProject[];
  readonly future: readonly PrintProject[];
  /** Consecutive edits with the same key share one history step (typing, number fields). */
  readonly coalesceKey: string | undefined;
  /** Counts project changes; persistence compares it with the revision it last saved. */
  readonly revision: number;
  readonly selectedCardId: string | undefined;
}

export type EditorAction =
  | { readonly type: 'fork'; readonly id: string; readonly from: string; readonly name: string }
  | { readonly type: 'load'; readonly project: PrintProject }
  /** `silent` replaces the name without a history step or a new revision (default-name fill-in). */
  | { readonly type: 'rename'; readonly name: string; readonly silent?: boolean }
  | { readonly type: 'addCards'; readonly kind: CardKind; readonly ids: readonly string[] }
  | { readonly type: 'removeCard'; readonly cardId: string }
  | { readonly type: 'duplicateCard'; readonly cardId: string; readonly newId: string }
  | { readonly type: 'moveCard'; readonly cardId: string; readonly delta: -1 | 1 }
  | {
      readonly type: 'setImage';
      readonly cardId: string;
      readonly side: Side;
      readonly image: ImportedImage;
      /** The side's file when the change was asked for; `null` means the side was empty. */
      readonly expectedFile?: string | null;
    }
  | { readonly type: 'removeImage'; readonly cardId: string; readonly side: Side }
  /** Swaps a side's file (e.g. the enhanced copy) and keeps its placement. */
  | {
      readonly type: 'replaceImage';
      readonly cardId: string;
      readonly side: Side;
      readonly fileName: string;
      /** The side's file when the change was asked for; `null` means the side was empty. */
      readonly expectedFile?: string | null;
    }
  | { readonly type: 'swapSides'; readonly cardId: string }
  /** EDIT-TURNS: one clockwise quarter turn of a side's image. */
  | { readonly type: 'rotateSide'; readonly cardId: string; readonly side: Side }
  | { readonly type: 'setCardKind'; readonly cardId: string; readonly kind: CardKind }
  | { readonly type: 'clearCard'; readonly cardId: string }
  | {
      readonly type: 'setPlacement';
      readonly cardId: string;
      readonly side: Side;
      readonly placement: CardImagePlacement;
    }
  | {
      readonly type: 'bulkImport';
      readonly images: readonly ImportedImage[];
      readonly target: BulkTarget;
      readonly newIds: readonly string[];
    }
  | { readonly type: 'sameBack'; readonly kind: CardKind; readonly image: ImportedImage }
  /** A generated CSV batch replaces this project's cards and mode; the id and settings stay. */
  | { readonly type: 'adoptBatch'; readonly project: PrintProject }
  | { readonly type: 'setPersonalPhoto'; readonly photo: PersonalPhoto; readonly coalesce?: string }
  | { readonly type: 'setDocumentJob'; readonly job: DocumentJob; readonly coalesce?: string }
  | {
      readonly type: 'updateSettings';
      readonly patch: Partial<ProjectSettings>;
      readonly coalesce?: string;
    }
  | { readonly type: 'applyMarginPreset'; readonly preset: MarginPreset }
  | { readonly type: 'setExportDpi'; readonly dpi: number }
  | {
      readonly type: 'setPaper';
      readonly paper: PaperSizeOption;
      readonly profileId: PrinterProfileId;
    }
  | {
      readonly type: 'setAutoOptimize';
      readonly enabled: boolean;
      readonly profileId: PrinterProfileId;
    }
  | { readonly type: 'optimize'; readonly profileId: PrinterProfileId }
  | {
      readonly type: 'applyPrinter';
      readonly profileId: PrinterProfileId;
      readonly nickname?: string;
      readonly measured?: MeasuredCalibration;
    }
  | { readonly type: 'select'; readonly cardId: string | undefined }
  /** PRE-2: a preflight issue's one-tap correction, as one undo step. */
  | { readonly type: 'applyFix'; readonly fix: PreflightFix }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' };

export function initialEditorState(project: PrintProject): EditorState {
  return {
    project: normalized(project),
    past: [],
    future: [],
    coalesceKey: undefined,
    revision: 0,
    selectedCardId: undefined,
  };
}

/** Records `next` as a new revision, with one history step unless it coalesces with the last edit. */
function commit(state: EditorState, next: PrintProject, coalesce?: string): EditorState {
  if (next === state.project) return state;
  const project = normalized(next);
  // Normalization always allocates, even when every stored value stayed the same.
  if (JSON.stringify(project) === JSON.stringify(state.project)) return state;
  const merges = coalesce !== undefined && coalesce === state.coalesceKey;
  const past = merges ? state.past : [...state.past, state.project].slice(-HISTORY_LIMIT);
  const selected = project.cards.some((c) => c.id === state.selectedCardId)
    ? state.selectedCardId
    : undefined;
  return {
    project,
    past,
    future: [],
    coalesceKey: coalesce,
    revision: state.revision + 1,
    selectedCardId: selected,
  };
}

const mapCard = (
  project: PrintProject,
  cardId: string,
  change: (card: CardEntry) => CardEntry,
): PrintProject => {
  if (!project.cards.some((c) => c.id === cardId)) return project;
  return { ...project, cards: project.cards.map((c) => (c.id === cardId ? change(c) : c)) };
};

const cleared = (card: CardEntry, side: Side): CardEntry => {
  const { frontImageFileName, backImageFileName, ...rest } = card;
  const keep = side === 'front' ? { backImageFileName } : { frontImageFileName };
  return {
    ...rest,
    ...(keep.backImageFileName === undefined ? {} : { backImageFileName: keep.backImageFileName }),
    ...(keep.frontImageFileName === undefined
      ? {}
      : { frontImageFileName: keep.frontImageFileName }),
    ...(side === 'front'
      ? { frontPlacement: DEFAULT_PLACEMENT, frontQuarterTurns: 0 }
      : { backPlacement: DEFAULT_PLACEMENT, backQuarterTurns: 0 }),
  };
};

function swapped(card: CardEntry): CardEntry {
  const { frontImageFileName: front, backImageFileName: back, ...rest } = card;
  return {
    ...rest,
    ...(back === undefined ? {} : { frontImageFileName: back }),
    ...(front === undefined ? {} : { backImageFileName: front }),
    frontPlacement: card.backPlacement,
    backPlacement: card.frontPlacement,
    frontQuarterTurns: card.backQuarterTurns,
    backQuarterTurns: card.frontQuarterTurns,
  };
}

/** Swaps `card` with its neighbour of the same kind (list order = display order per kind). */
function moved(cards: readonly CardEntry[], cardId: string, delta: -1 | 1): readonly CardEntry[] {
  const index = cards.findIndex((c) => c.id === cardId);
  const card = cards[index];
  if (card === undefined) return cards;
  let other = index + delta;
  while (cards[other] !== undefined && cards[other]?.kind !== card.kind) other += delta;
  const neighbour = cards[other];
  if (neighbour === undefined) return cards;
  const copy = [...cards];
  copy[index] = neighbour;
  copy[other] = card;
  return copy;
}

const stripped = (card: CardEntry): CardEntry => {
  const { frontImageFileName: _front, backImageFileName: _back, ...rest } = card;
  return {
    ...rest,
    frontPlacement: DEFAULT_PLACEMENT,
    backPlacement: DEFAULT_PLACEMENT,
    frontQuarterTurns: 0,
    backQuarterTurns: 0,
  };
};

function reduceProject(project: PrintProject, action: EditorAction): PrintProject {
  switch (action.type) {
    case 'addCards': {
      const room = Math.max(0, MAXIMUM_CARDS_PER_PROJECT - project.cards.length);
      const ids = action.ids.slice(0, room);
      if (ids.length === 0) return project;
      return {
        ...project,
        cards: [
          ...project.cards,
          ...ids.map((id, i) =>
            createCardEntry({ id, kind: action.kind, order: project.cards.length + i }),
          ),
        ],
      };
    }
    case 'removeCard':
      return { ...project, cards: project.cards.filter((c) => c.id !== action.cardId) };
    case 'duplicateCard': {
      const index = project.cards.findIndex((c) => c.id === action.cardId);
      const original = project.cards[index];
      if (original === undefined || project.cards.length >= MAXIMUM_CARDS_PER_PROJECT) {
        return project;
      }
      const copy: CardEntry = { ...original, id: action.newId };
      return {
        ...project,
        cards: [...project.cards.slice(0, index + 1), copy, ...project.cards.slice(index + 1)],
      };
    }
    case 'moveCard':
      return { ...project, cards: [...moved(project.cards, action.cardId, action.delta)] };
    case 'setImage':
      if (action.expectedFile !== undefined) {
        const card = project.cards.find((c) => c.id === action.cardId);
        if (!card || (imageOf(card, action.side) ?? null) !== action.expectedFile) return project;
      }
      return mapCard(project, action.cardId, (c) => withImage(c, action.side, action.image));
    case 'replaceImage':
      if (action.expectedFile !== undefined) {
        const card = project.cards.find((c) => c.id === action.cardId);
        if (!card || (imageOf(card, action.side) ?? null) !== action.expectedFile) return project;
      }
      return mapCard(project, action.cardId, (c) =>
        action.side === 'front'
          ? { ...c, frontImageFileName: action.fileName }
          : { ...c, backImageFileName: action.fileName },
      );
    case 'removeImage':
      return mapCard(project, action.cardId, (c) =>
        imageOf(c, action.side) === undefined ? c : cleared(c, action.side),
      );
    case 'swapSides':
      return mapCard(project, action.cardId, swapped);
    case 'rotateSide':
      return mapCard(project, action.cardId, (c) =>
        imageOf(c, action.side) === undefined
          ? c
          : action.side === 'front'
            ? { ...c, frontQuarterTurns: normalizeQuarterTurns(c.frontQuarterTurns + 1) }
            : { ...c, backQuarterTurns: normalizeQuarterTurns(c.backQuarterTurns + 1) },
      );
    case 'setCardKind':
      // A card only changes kind inside a mode that lists both.
      return modeCardKinds(project.mode).includes(action.kind)
        ? mapCard(project, action.cardId, (c) =>
            c.kind === action.kind ? c : { ...c, kind: action.kind },
          )
        : project;
    case 'clearCard':
      return mapCard(project, action.cardId, stripped);
    case 'setPlacement':
      return mapCard(project, action.cardId, (c) =>
        action.side === 'front'
          ? { ...c, frontPlacement: normalizePlacement(action.placement) }
          : { ...c, backPlacement: normalizePlacement(action.placement) },
      );
    case 'bulkImport': {
      const result = fillImages(project, action.images, action.target, action.newIds);
      return result.assigned === 0 ? project : { ...project, cards: [...result.cards] };
    }
    case 'sameBack':
      return { ...project, cards: withSameBack(project.cards, action.kind, action.image) };
    case 'adoptBatch': {
      // QA-E2: in a mixed project the batch replaces only its own kind's cards.
      const kinds = new Set(action.project.cards.map((c) => c.kind));
      return project.mode === 'mixed'
        ? {
            ...project,
            cards: [...project.cards.filter((c) => !kinds.has(c.kind)), ...action.project.cards],
            name: project.name === '' ? action.project.name : project.name,
          }
        : {
            ...project,
            mode: action.project.mode,
            cards: action.project.cards,
            name: project.name === '' ? action.project.name : project.name,
          };
    }
    case 'setPersonalPhoto':
      return { ...project, personalPhoto: action.photo };
    case 'setDocumentJob':
      return { ...project, documentJob: action.job };
    case 'applyFix': {
      const { fix } = action;
      if (fix.kind === 'safeArea') {
        return reduceSettings(project, {
          type: 'updateSettings',
          patch: { safeAreaMM: DEFAULT_SAFE_AREA_MM },
        });
      }
      return fix.sides.reduce<PrintProject>(
        (p, { cardId, side }) =>
          reduceProject(
            p,
            fix.kind === 'resetPlacement'
              ? { type: 'setPlacement', cardId, side, placement: DEFAULT_PLACEMENT }
              : { type: fix.kind === 'rotate' ? 'rotateSide' : 'removeImage', cardId, side },
          ),
        project,
      );
    }
    default:
      return project;
  }
}

const withSettings = (project: PrintProject, settings: ProjectSettings): PrintProject => ({
  ...project,
  settings,
});

function reduceSettings(project: PrintProject, action: EditorAction): PrintProject {
  const { settings } = project;
  switch (action.type) {
    case 'updateSettings':
      return withSettings(project, { ...settings, ...action.patch });
    case 'applyMarginPreset':
      // A hand-picked preset switches automatic tuning off (applyMarginPreset in Swift).
      return withSettings(project, {
        ...applyMarginPreset(settings, action.preset),
        autoOptimizeForPrinter: false,
      });
    case 'setExportDpi':
      return withSettings(project, {
        ...settings,
        exportDPI: action.dpi,
        autoOptimizeForPrinter: false,
      });
    case 'setPaper':
      return optimizeOutput(
        withSettings(project, { ...settings, paperSize: action.paper }),
        action.profileId,
      );
    case 'setAutoOptimize': {
      const next = withSettings(project, { ...settings, autoOptimizeForPrinter: action.enabled });
      return action.enabled ? optimizeOutput(next, action.profileId) : next;
    }
    case 'optimize':
      return optimizeOutput(project, action.profileId);
    case 'applyPrinter':
      return optimizeOutput(
        withSettings(
          project,
          applyPrinterProfile(settings, action.profileId, {
            ...(action.nickname === undefined ? {} : { nickname: action.nickname }),
            ...(action.measured === undefined ? {} : { measured: action.measured }),
          }),
        ),
        action.profileId,
      );
    default:
      return project;
  }
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'fork': {
      const rekey = (p: PrintProject) => ({
        ...p,
        id: action.id,
        name: p.name === action.from ? action.name : p.name,
      });
      return {
        ...state,
        project: rekey(state.project),
        past: state.past.map(rekey),
        future: state.future.map(rekey),
      };
    }
    case 'load':
      return initialEditorState(action.project);
    case 'select':
      return state.selectedCardId === action.cardId
        ? state
        : { ...state, selectedCardId: action.cardId };
    case 'undo': {
      const previous = state.past.at(-1);
      if (previous === undefined) return state;
      return {
        ...state,
        project: previous,
        past: state.past.slice(0, -1),
        future: [state.project, ...state.future].slice(0, HISTORY_LIMIT),
        coalesceKey: undefined,
        revision: state.revision + 1,
      };
    }
    case 'redo': {
      const [next, ...rest] = state.future;
      if (next === undefined) return state;
      return {
        ...state,
        project: next,
        past: [...state.past, state.project].slice(-HISTORY_LIMIT),
        future: rest,
        coalesceKey: undefined,
        revision: state.revision + 1,
      };
    }
    case 'rename': {
      if (state.project.name === action.name) return state;
      if (action.silent === true) {
        // QA-E8: the default name fills an empty name only; never one typed meanwhile.
        if (state.project.name.trim() !== '') return state;
        return { ...state, project: { ...state.project, name: action.name } };
      }
      return commit(state, { ...state.project, name: action.name }, 'rename');
    }
    case 'updateSettings':
      return commit(state, reduceSettings(state.project, action), action.coalesce);
    case 'applyMarginPreset':
    case 'setExportDpi':
    case 'setPaper':
    case 'setAutoOptimize':
    case 'optimize':
    case 'applyPrinter':
      return commit(state, reduceSettings(state.project, action));
    case 'setPersonalPhoto':
    case 'setDocumentJob':
      return commit(state, reduceProject(state.project, action), action.coalesce);
    case 'setPlacement':
      // One project-level undo step per adjust session; the adjust screen keeps its own history.
      return commit(
        state,
        reduceProject(state.project, action),
        `placement:${action.cardId}:${action.side}`,
      );
    default:
      return commit(state, reduceProject(state.project, action));
  }
}

export const canUndo = (state: EditorState): boolean => state.past.length > 0;
export const canRedo = (state: EditorState): boolean => state.future.length > 0;

export { suggestedPlacement };
