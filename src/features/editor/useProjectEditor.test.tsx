import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/app/i18n';
import { createPrintProject } from '@/domain/models/printProject';
import { storage } from '@/services/storage';
import { ToastProvider } from '@/ui';
import { useProjectEditor } from './useProjectEditor';

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nProvider>
    <ToastProvider dismissLabel="x">{children}</ToastProvider>
  </I18nProvider>
);

async function editSession(id: string, names: readonly string[]): Promise<void> {
  const { result, unmount } = renderHook(() => useProjectEditor({ kind: 'project', id }), {
    wrapper,
  });
  await waitFor(() => {
    expect(result.current.status).toBe('ready');
  });
  for (const name of names) {
    act(() => {
      result.current.dispatch({ type: 'rename', name });
    });
    await act(() => result.current.saveNow());
  }
  unmount();
}

describe('useProjectEditor history', () => {
  it('B4: the first save of each editor session keeps the state before it as a version', async () => {
    const s = storage();
    const before = await s.projects.save(
      createPrintProject({ name: 'Before', mode: 'unifiedOnly' }, new Date()),
    );
    const versions = () => s.db.projectVersions.where('projectId').equals(before.id).count();

    await editSession(before.id, ['A', 'B', 'C']);
    expect((await s.projects.get(before.id))?.name).toBe('C');
    expect(await versions()).toBe(1);

    await editSession(before.id, ['D']);
    const history = await s.db.projectVersions.where('projectId').equals(before.id).sortBy('key');
    expect(history.map((v) => v.record.name)).toEqual(['Before', 'C']);
    expect((await s.projects.restorePreviousVersion(before.id)).name).toBe('C');
  });
});
