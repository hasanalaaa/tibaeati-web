import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, openApp, test } from './fixtures';

test.describe('@r1 shell', () => {
  test('every top-level route renders in Arabic RTL', async ({ page }) => {
    for (const hash of ['/', '/library', '/settings', '/printers']) {
      await openApp(page, hash);
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expect(page.locator('main, [role="main"]').first()).toBeVisible();
    }
  });

  test('works offline after the first load', async ({ page, context }) => {
    await openApp(page, '/');
    await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active !== null);
    await page.reload();
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('link').first()).toBeVisible();
    await context.setOffline(false);
  });

  test('the production bundle has no test hook', async () => {
    const dir = 'dist/assets';
    for (const file of await readdir(dir)) {
      if (!file.endsWith('.js')) continue;
      expect(await readFile(join(dir, file), 'utf8')).not.toContain('__tibaeatiTest');
    }
  });
});
