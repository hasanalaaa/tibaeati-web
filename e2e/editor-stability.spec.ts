import { expect, openApp, seedCards, test } from './fixtures';

test('two tabs editing the same project retain both edits after reload', async ({
  page,
  context,
}) => {
  await openApp(page, '/');
  const id = await seedCards(page, {
    name: 'Start',
    mode: 'unifiedOnly',
    cards: [{ kind: 'unified', front: '#1c898f', back: null }],
  });
  const other = await context.newPage();
  await openApp(page, '/project/' + id);
  await openApp(other, '/project/' + id);
  const field = (p: typeof page) => p.getByRole('textbox', { name: 'اسم المشروع' });
  await expect(field(page)).toHaveValue('Start');
  await expect(field(other)).toHaveValue('Start');
  await field(page).fill('First');
  await page.getByRole('button', { name: 'حفظ المشروع الآن' }).click();
  await expect(page.getByText(/محفوظ في المشاريع/)).toBeVisible();
  await field(other).fill('Second');
  await other.getByRole('button', { name: 'حفظ المشروع الآن' }).click();
  await expect(other.getByText(/نسخة منفصلة/)).toBeVisible();
  expect(other.url()).not.toEqual(page.url());
  await page.reload();
  await other.reload();
  await expect(field(page)).toHaveValue('First');
  await expect(field(other)).toHaveValue(/Second/);
  await other.close();
});

test('on a narrow screen the export action leaves the editor and navigation usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openApp(page, '/mode/unifiedOnly');
  await expect(page.getByRole('button', { name: /توليد/ })).toBeVisible();
  const main = page.getByRole('main');
  const bounds = await main.evaluate((el) => {
    const scroller = el.parentElement;
    const button = scroller?.nextElementSibling?.querySelector('button');
    const nav = document.querySelector('nav');
    if (!scroller || !button || !nav) throw new Error('missing controls');
    return {
      end: scroller.getBoundingClientRect().bottom,
      start: button.getBoundingClientRect().top,
      bottom: button.getBoundingClientRect().bottom,
      nav: nav.getBoundingClientRect().top,
    };
  });
  expect(bounds.end).toBeLessThanOrEqual(bounds.start);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.nav);
});

test('keyboard focus returns to the picture action after closing the editor sheet', async ({
  page,
}) => {
  await openApp(page, '/');
  const id = await seedCards(page, {
    name: 'Focus',
    mode: 'unifiedOnly',
    cards: [{ kind: 'unified', front: '#1c898f', back: null }],
  });
  await openApp(page, '/project/' + id);
  const edit = page.locator('article').first().getByRole('button', { name: 'تعديل', exact: true });
  await edit.focus();
  await edit.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'إغلاق' }).click();
  await expect(dialog).toBeHidden();
  await expect(edit).toBeFocused();
});

test('an open editor protects its files from a replace restore in another tab', async ({
  page,
  context,
}) => {
  await openApp(page, '/');
  const id = await seedCards(page, {
    name: 'Keep',
    mode: 'unifiedOnly',
    cards: [{ kind: 'unified', front: '#1c898f', back: null }],
  });
  await openApp(page, '/project/' + id);
  await expect(page.getByRole('textbox', { name: 'اسم المشروع' })).toHaveValue('Keep');
  const other = await context.newPage();
  await openApp(other, '/settings');
  const restore = () =>
    other.evaluate(async () => {
      interface Backup {
        exportAll: () => Promise<Blob>;
        importAll: (file: Blob, options: { mode: 'replace' }) => Promise<{ projects: number }>;
      }
      const { backup } = (
        window as unknown as { __tibaeatiTest: { storage: () => { backup: Backup } } }
      ).__tibaeatiTest.storage();
      const file = await backup.exportAll();
      try {
        return (await backup.importAll(file, { mode: 'replace' })).projects;
      } catch (error) {
        return error instanceof Error ? error.message : 'unknown';
      }
    });
  expect(await restore()).toBe('storageBusy');
  await page.close();
  await expect.poll(restore).toBe(1);
  await other.close();
});
