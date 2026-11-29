import { expect, openApp, seedCards, test } from './fixtures';

interface Hook {
  storage: () => {
    backup: {
      exportAll: () => Promise<Blob>;
      importAll: (f: Blob, o: { mode: 'merge' | 'replace' }) => Promise<{ blobs: number }>;
      exportProject: (id: string) => Promise<Blob>;
      importProject: (f: Blob) => Promise<string>;
    };
    db: { blobs: { count: () => Promise<number> } };
  };
}

test.describe('@h1 backup restore in a real browser', () => {
  test('a multi-file backup restores in replace and merge mode, and a project imports', async ({
    page,
  }) => {
    await openApp(page, '/');
    const id = await seedCards(page, {
      name: 'Backup',
      mode: 'unifiedOnly',
      cards: [
        { kind: 'unified', front: '#1c898f', back: '#d97706' },
        { kind: 'unified', front: '#64748b', back: '#be123c' },
        { kind: 'unified', front: '#0f766e', back: '#7c3aed' },
      ],
    });
    const result = await page.evaluate(async (projectId) => {
      const store = (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest.storage();
      const all = await store.backup.exportAll();
      const replaced = await store.backup.importAll(all, { mode: 'replace' });
      const afterReplace = await store.db.blobs.count();
      const merged = await store.backup.importAll(all, { mode: 'merge' });
      const one = await store.backup.exportProject(projectId);
      const copyId = await store.backup.importProject(one);
      return {
        replaced: replaced.blobs,
        afterReplace,
        merged: merged.blobs,
        copied: copyId !== projectId,
      };
    }, id);
    expect(result).toEqual({ replaced: 6, afterReplace: 6, merged: 6, copied: true });
  });
});
