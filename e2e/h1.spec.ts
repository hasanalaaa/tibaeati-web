import { expect, openApp, seedCards, test } from './fixtures';

interface Hook {
  storage: () => {
    backup: {
      lastBackupAt: () => Promise<string | undefined>;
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

test('@h1 DATA-1 an encrypted backup saves and restores through Settings', async ({ page }) => {
  test.setTimeout(60_000);
  await openApp(page, '/');
  const id = await seedCards(page, {
    name: 'Sealed',
    mode: 'unifiedOnly',
    cards: [{ kind: 'unified', front: '#1c898f', back: '#d97706' }],
  });
  await openApp(page, '/settings');
  await page.getByRole('switch', { name: 'تشفير بكلمة مرور' }).check();
  await page.getByLabel('كلمة المرور', { exact: true }).fill('correct horse');
  await page.getByLabel('أعد كتابة كلمة المرور').fill('correct horse');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'تصدير كل البيانات' }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toMatch(/^tibaeati-backup-.*\.tbk$/);
  const path = await saved.path();

  await page.evaluate(
    (projectId) =>
      (
        window as unknown as {
          __tibaeatiTest: {
            storage: () => { projects: { delete: (id: string) => Promise<void> } };
          };
        }
      ).__tibaeatiTest
        .storage()
        .projects.delete(projectId),
    id,
  );
  const unlock = async (passphrase: string) => {
    await page.locator('input[type="file"]').setInputFiles(path);
    const dialog = page.getByRole('dialog', { name: 'نسخة مشفّرة' });
    await dialog.getByLabel('كلمة المرور').fill(passphrase);
    await dialog.getByRole('button', { name: 'فتح واستعادة' }).click();
  };
  await unlock('wrong horse');
  await expect(page.getByText('كلمة المرور خاطئة أو الملف تالف')).toBeVisible({ timeout: 15_000 });
  await unlock('correct horse');
  await expect(page.getByText('تمت الاستعادة: 1 مشروع')).toBeVisible({ timeout: 15_000 });
  await openApp(page, '/library');
  await expect(page.getByText('Sealed')).toBeVisible();
});

test('cancelling the standalone share sheet keeps the previous backup date', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperties(Navigator.prototype, {
      standalone: { get: () => true },
      maxTouchPoints: { get: () => 5 },
      canShare: { value: () => true },
      share: { value: () => Promise.reject(new DOMException('cancelled', 'AbortError')) },
    });
  });
  await openApp(page, '/settings');
  const lastBackup = () =>
    page.evaluate(() =>
      (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest
        .storage()
        .backup.lastBackupAt(),
    );
  expect(await lastBackup()).toBeUndefined();
  await page.getByRole('button', { name: 'تصدير كل البيانات' }).click();
  await expect(page.getByText('لم تُحفظ النسخة الاحتياطية.')).toBeVisible();
  expect(await lastBackup()).toBeUndefined();
});

test('opening a backup without sharing does not record a save', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperties(Navigator.prototype, {
      standalone: { get: () => true },
      maxTouchPoints: { get: () => 5 },
      canShare: { value: () => false },
    });
    window.open = () => window;
  });
  await openApp(page, '/settings');
  await page.getByRole('button', { name: 'تصدير كل البيانات' }).click();
  await expect(page.getByText(/احفظ الملف من النافذة الجديدة/)).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest
        .storage()
        .backup.lastBackupAt(),
    ),
  ).toBeUndefined();
});
