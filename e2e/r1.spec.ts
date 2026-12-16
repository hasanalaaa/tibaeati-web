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

  test('the first visit installs the whole app, then everything works offline', async ({
    page,
    context,
  }) => {
    await openApp(page, '/');
    // The first install takes over this page (no reload) with every file precached.
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const cached = await page.evaluate(async () => {
      let count = 0;
      for (const name of await caches.keys())
        count += (await (await caches.open(name)).keys()).length;
      return count;
    });
    const urls = new Set((await readFile('dist-e2e/sw.js', 'utf8')).match(/"url":"[^"]+"/g) ?? []);
    expect(urls.size).toBeGreaterThan(10);
    expect(cached).toBeGreaterThanOrEqual(urls.size);
    await context.setOffline(true);
    for (const hash of ['/', '/settings', '/mode/unifiedOnly']) {
      await page.goto(`./#${hash}`);
      await expect(page.locator('main, [role="main"]').first()).toBeVisible();
    }
    await page.reload();
    await expect(page.getByRole('link').first()).toBeVisible();
    await expect(page.locator('[data-installing]')).toHaveCount(0);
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

test('startup runs without blocked script evaluation', async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      if (event.blockedURI === 'eval') document.documentElement.dataset.blockedEval = 'yes';
    });
  });
  await openApp(page, '/settings');
  await expect(page.getByRole('heading', { name: 'الإعدادات', level: 1 })).toBeVisible();
  expect(await page.locator('html').getAttribute('data-blocked-eval')).toBeNull();
});
