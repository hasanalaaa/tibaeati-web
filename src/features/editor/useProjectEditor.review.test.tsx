import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/app/i18n';
import { createPrintProject } from '@/domain/models/printProject';
import { storage } from '@/services/storage';
import { ToastProvider } from '@/ui';
import { useProjectEditor } from './useProjectEditor';
import type * as Scan from '@/services/scan';

const pdfPages = vi.hoisted(() => vi.fn());
vi.mock('@/services/scan', async (importOriginal) => {
  const actual = await importOriginal<typeof Scan>();
  return { ...actual, pdfPagesAsImages: pdfPages };
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nProvider>
    <ToastProvider dismissLabel="x">{children}</ToastProvider>
  </I18nProvider>
);

afterEach(() => {
  vi.restoreAllMocks();
  pdfPages.mockReset();
});

async function openSaved() {
  const s = storage();
  const saved = await s.projects.save(
    createPrintProject({ name: 'Start', mode: 'unifiedOnly' }, new Date()),
  );
  const hook = renderHook(() => useProjectEditor({ kind: 'project', id: saved.id }), { wrapper });
  await waitFor(() => expect(hook.result.current.status).toBe('ready'));
  return hook;
}

it('Back after a failed save warns once, then leaves on the second press', async () => {
  const { result, unmount } = await openSaved();
  vi.spyOn(storage().projects, 'save').mockRejectedValue(new Error('disk'));
  act(() => result.current.dispatch({ type: 'rename', name: 'Unsaved' }));
  const go = vi.fn();
  await act(() => result.current.leave(go));
  expect(go).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('اضغط رجوع مرة ثانية');
  await act(() => result.current.leave(go));
  expect(go).toHaveBeenCalledTimes(1);
  unmount();
});

it('Back leaves at once when the save succeeds', async () => {
  const { result, unmount } = await openSaved();
  act(() => result.current.dispatch({ type: 'rename', name: 'Saved' }));
  const go = vi.fn();
  await act(() => result.current.leave(go));
  expect(go).toHaveBeenCalledTimes(1);
  unmount();
});

it('a one-side pick renders only the first page of a PDF', async () => {
  const { result, unmount } = await openSaved();
  pdfPages.mockResolvedValue({ files: [], truncated: true });
  const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'a.pdf', {
    type: 'application/pdf',
  });
  await act(async () => {
    await result.current.importFiles([pdf], 1);
  });
  expect(pdfPages).toHaveBeenCalledWith(pdf, 1);
  await act(async () => {
    await result.current.importFiles([pdf]);
  });
  expect(pdfPages).toHaveBeenLastCalledWith(pdf, 60);
  unmount();
});
