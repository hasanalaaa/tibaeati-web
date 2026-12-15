import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/app/i18n';
import { createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import { storage } from '@/services/storage';
import { ToastProvider } from '@/ui';
import { useProjectEditor } from './useProjectEditor';

const gate = vi.hoisted(() => {
  const state: { release?: () => void } = {};
  const wait = new Promise<void>((resolve) => {
    state.release = resolve;
  });
  return {
    wait,
    release: () => {
      state.release?.();
    },
  };
});

vi.mock('@/services/image', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  // The project's existing images are measured slowly; new imports at once.
  probeImage: async (blob: Blob) => {
    if ((await blob.text()).startsWith('OLD')) await gate.wait;
    return { width: 1000, height: 630, format: 'png', orientation: 1 };
  },
  fitStoredImage: () => Promise.resolve(undefined),
  isLowGrade: () => Promise.resolve(false),
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nProvider>
    <ToastProvider dismissLabel="x">{children}</ToastProvider>
  </I18nProvider>
);

it('QA-E3: images imported while the project is still being measured keep their size', async () => {
  const s = storage();
  const old = await s.blobs.put(new Blob(['OLD-1'], { type: 'image/png' }), {
    mimeType: 'image/png',
  });
  const saved = await s.projects.save(
    createPrintProject(
      {
        name: 'P',
        mode: 'unifiedOnly',
        cards: [createCardEntry({ kind: 'unified', order: 0, frontImageFileName: old })],
      },
      new Date(),
    ),
  );
  const { result } = renderHook(() => useProjectEditor({ kind: 'project', id: saved.id }), {
    wrapper,
  });
  await waitFor(() => {
    expect(result.current.status).toBe('ready');
  });
  let added = '';
  await act(async () => {
    const imported = await result.current.importFiles([
      new File(['NEW-1'], 'n.png', { type: 'image/png' }),
    ]);
    added = imported.images[0]?.fileName ?? '';
  });
  expect(added).not.toBe('');
  await act(async () => {
    gate.release();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(result.current.dims.has(added)).toBe(true);
  expect(result.current.dims.has(old)).toBe(true);
});
