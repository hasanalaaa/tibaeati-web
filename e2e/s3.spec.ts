import { expect, imageFile, openApp, projectCount, shot, test } from './fixtures';

test.describe('@s3 card editor', () => {
  test('a draft reaches the library only after its first image and survives a reload', async ({
    page,
  }) => {
    await openApp(page, '/mode/unifiedOnly');
    await expect(page.getByRole('heading', { name: 'البطاقة الموحدة', level: 1 })).toBeVisible();
    expect(await projectCount(page)).toBe(0);

    const first = page.locator('article').first();
    await first
      .locator('input[type=file]:not([capture])')
      .setInputFiles(await imageFile(page, '#1c898f'));
    await expect(first.getByText('جاهزة')).toBeVisible();
    await expect.poll(() => projectCount(page)).toBe(1);

    await first.getByRole('radio', { name: 'الظهر' }).check();
    await first
      .locator('input[type=file]:not([capture])')
      .setInputFiles(await imageFile(page, '#d97706'));
    await expect(first.getByText('جاهزة')).toBeVisible();

    await first.getByRole('button', { name: 'تعديل' }).click();
    const stage = page.getByRole('application');
    await stage.focus();
    for (let i = 0; i < 3; i++) await stage.press('ArrowRight');
    await expect(page.getByText('X 3% / Y 0%')).toBeVisible();
    await expect(page.locator('dialog').getByRole('button', { name: 'تراجع' })).toBeEnabled();
    await shot(page, 's3', 'adjust');
    await page.getByRole('button', { name: 'إغلاق' }).click();

    await page.getByRole('button', { name: 'تراجع' }).first().click();
    await page.getByRole('button', { name: 'إعادة' }).first().click();

    await expect(page.getByText('محفوظ في المشاريع')).toBeVisible();
    await expect(page).toHaveURL(/#\/project\//);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 's3', 'editor-top');
    await page.locator('article').first().scrollIntoViewIfNeeded();
    await shot(page, 's3', 'editor-card');
    await page.reload();
    await expect(page.locator('article').first().getByText('جاهزة')).toBeVisible();
    expect(await projectCount(page)).toBe(1);
  });
});
