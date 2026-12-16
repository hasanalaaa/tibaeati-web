import { describe, expect, it } from 'vitest';
import { createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import { editorReducer, initialEditorState } from './editorState';

describe('QA editor reducer', () => {
  it('E2: a CSV batch in a mixed project replaces only its own kind and keeps the mode', () => {
    const unified = createCardEntry({ kind: 'unified', order: 0, frontImageFileName: 'u.jpg' });
    const housingOld = createCardEntry({ kind: 'housing', order: 0, frontImageFileName: 'h.jpg' });
    const project = createPrintProject(
      { name: 'mix', mode: 'mixed', cards: [unified, housingOld] },
      new Date(0),
    );
    const batchCard = createCardEntry({ kind: 'housing', order: 0, frontImageFileName: 'art.jpg' });
    const batch = createPrintProject(
      { name: 'csv', mode: 'housingOnly', cards: [batchCard] },
      new Date(0),
    );
    const next = editorReducer(initialEditorState(project), { type: 'adoptBatch', project: batch });
    expect(next.project.mode).toBe('mixed');
    expect(next.project.cards.map((c) => `${c.kind}:${c.frontImageFileName ?? ''}`).sort()).toEqual(
      ['housing:art.jpg', 'unified:u.jpg'],
    );
    // A single-kind project still takes the batch whole, as before.
    const single = createPrintProject(
      { name: 'one', mode: 'unifiedOnly', cards: [unified] },
      new Date(0),
    );
    const replaced = editorReducer(initialEditorState(single), {
      type: 'adoptBatch',
      project: batch,
    });
    expect(replaced.project.mode).toBe('housingOnly');
  });

  it('E8: the automatic default name never replaces a name typed during the first save', () => {
    const project = createPrintProject({ name: '', mode: 'unifiedOnly' }, new Date(0));
    let state = editorReducer(initialEditorState(project), { type: 'rename', name: 'بطاقات أحمد' });
    state = editorReducer(state, { type: 'rename', name: 'بطاقة موحدة 15/12', silent: true });
    expect(state.project.name).toBe('بطاقات أحمد');
    // With nothing typed it still fills the empty name.
    const empty = editorReducer(initialEditorState(project), {
      type: 'rename',
      name: 'بطاقة موحدة 15/12',
      silent: true,
    });
    expect(empty.project.name).toBe('بطاقة موحدة 15/12');
  });
});

it('discards a stale camera result and avoids empty undo steps', () => {
  const card = createCardEntry({ kind: 'unified', order: 0, frontImageFileName: 'new.jpg' });
  const state = initialEditorState(
    createPrintProject({ name: 'test', mode: 'unifiedOnly', cards: [card] }, new Date()),
  );
  expect(
    editorReducer(state, {
      type: 'setImage',
      cardId: card.id,
      side: 'front',
      expectedFile: 'old.jpg',
      image: { fileName: 'flat.png', width: 40, height: 20 },
    }),
  ).toBe(state);
  expect(editorReducer(state, { type: 'removeImage', cardId: card.id, side: 'back' })).toBe(state);
  expect(editorReducer(state, { type: 'updateSettings', patch: {} })).toBe(state);
});

it('a stale pick for an empty side does not overwrite the newer pick', () => {
  const card = createCardEntry({ kind: 'unified', order: 0 });
  const empty = initialEditorState(
    createPrintProject({ name: 'test', mode: 'unifiedOnly', cards: [card] }, new Date()),
  );
  const pick = (state: typeof empty, fileName: string) =>
    editorReducer(state, {
      type: 'setImage',
      cardId: card.id,
      side: 'front',
      expectedFile: null,
      image: { fileName, width: 40, height: 20 },
    });
  const newer = pick(empty, 'b.jpg');
  expect(newer.project.cards[0]?.frontImageFileName).toBe('b.jpg');
  expect(pick(newer, 'a.jpg')).toBe(newer);
});
