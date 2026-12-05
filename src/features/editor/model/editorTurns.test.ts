import { describe, expect, it } from 'vitest';
import { CardEntrySchema, createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import { editorReducer, initialEditorState } from './editorState';

const image = (fileName: string) => ({ fileName, width: 1200, height: 760 });

function start() {
  const card = createCardEntry({ kind: 'unified', order: 0, frontImageFileName: 'f.jpg' });
  const project = createPrintProject(
    { name: 'p', mode: 'unifiedOnly', cards: [card] },
    new Date(0),
  );
  return { state: initialEditorState(project), id: card.id };
}

describe('EDIT-TURNS editor actions', () => {
  it('turns a side with an image a quarter at a time, wrapping after four', () => {
    const initial = start();
    const id = initial.id;
    let state = initial.state;
    for (let i = 0; i < 5; i += 1) {
      state = editorReducer(state, { type: 'rotateSide', cardId: id, side: 'front' });
    }
    expect(state.project.cards[0]?.frontQuarterTurns).toBe(1);
    // A side without an image has nothing to turn.
    const back = editorReducer(state, { type: 'rotateSide', cardId: id, side: 'back' });
    expect(back.project.cards).toEqual(state.project.cards);
  });

  it('swaps turns with the images, resets them for a new image, keeps them on duplicate', () => {
    const initial = start();
    const id = initial.id;
    let state = initial.state;
    state = editorReducer(state, { type: 'rotateSide', cardId: id, side: 'front' });
    state = editorReducer(state, { type: 'swapSides', cardId: id });
    expect(state.project.cards[0]).toMatchObject({
      backImageFileName: 'f.jpg',
      backQuarterTurns: 1,
      frontQuarterTurns: 0,
    });
    state = editorReducer(state, { type: 'duplicateCard', cardId: id, newId: crypto.randomUUID() });
    expect(state.project.cards.map((c) => c.backQuarterTurns)).toEqual([1, 1]);
    state = editorReducer(state, {
      type: 'setImage',
      cardId: id,
      side: 'back',
      image: image('new.jpg'),
    });
    expect(state.project.cards[0]?.backQuarterTurns).toBe(0);
    state = editorReducer(state, { type: 'undo' });
    expect(state.project.cards[0]?.backQuarterTurns).toBe(1);
  });

  it('reads projects saved before turns existed as upright', () => {
    const parsed = CardEntrySchema.parse({ id: crypto.randomUUID(), kind: 'unified', order: 0 });
    expect([parsed.frontQuarterTurns, parsed.backQuarterTurns]).toEqual([0, 0]);
    expect(CardEntrySchema.parse({ ...parsed, frontQuarterTurns: 7 }).frontQuarterTurns).toBe(3);
  });
});

describe('PRE-2 applyFix', () => {
  it('applies a preflight fix to every listed side as one undo step', () => {
    const { state, id } = start();
    const moved = editorReducer(state, {
      type: 'setPlacement',
      cardId: id,
      side: 'front',
      placement: { scale: 1, offsetX: 0.2, offsetY: 0 },
    });
    const sides = [{ cardId: id, side: 'front' as const }];
    const reset = editorReducer(moved, {
      type: 'applyFix',
      fix: { kind: 'resetPlacement', sides },
    });
    expect(reset.project.cards[0]?.frontPlacement).toEqual({ scale: 1, offsetX: 0, offsetY: 0 });
    const turned = editorReducer(reset, { type: 'applyFix', fix: { kind: 'rotate', sides } });
    expect(turned.project.cards[0]?.frontQuarterTurns).toBe(1);
    const removed = editorReducer(turned, {
      type: 'applyFix',
      fix: { kind: 'removeImage', sides },
    });
    expect(removed.project.cards[0]?.frontImageFileName).toBeUndefined();
    expect(editorReducer(removed, { type: 'undo' }).project).toEqual(turned.project);
    const narrow = editorReducer(state, {
      type: 'updateSettings',
      patch: { safeAreaMM: 1 },
    });
    const safe = editorReducer(narrow, { type: 'applyFix', fix: { kind: 'safeArea' } });
    expect(safe.project.settings.safeAreaMM).toBe(2.5);
  });
});
