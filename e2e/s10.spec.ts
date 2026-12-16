import type { Page } from '@playwright/test';
import { expect, openApp, seedCards, shot, test } from './fixtures';

interface Hook {
  storage: () => {
    printers: {
      current: () => Promise<{
        activePrinterId?: string;
        savedPrinters: { id: string; profileId: string; nickname: string }[];
      }>;
    };
    settings: { current: () => Promise<Record<string, unknown>> };
  };
}

const hook = (page: Page) =>
  page.evaluate(async () => {
    const h = (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest.storage();
    return { printers: await h.printers.current(), settings: await h.settings.current() };
  });

/** Simulates leaving the app and coming back (pagehide, then visible again). */
async function leaveAndReturn(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

test.describe('@s10 shell', () => {
  test('first launch walks through onboarding and saves the chosen printer', async ({ page }) => {
    await openApp(page, '/', { onboarded: false });
    await expect(page.getByRole('heading', { name: 'مرحباً بك في طباعتي' })).toBeVisible();
    await expect(page.getByText('خطوة 1 من 3')).toBeVisible();
    await shot(page, 's10', 'onboarding-welcome');
    await page.getByRole('button', { name: 'التالي' }).click();
    await page.getByRole('radio', { name: /Canon PIXMA G3411/ }).check();
    await page.getByRole('button', { name: 'التالي' }).click();
    await page.getByLabel('اسم مألوف للطابعة (اختياري)').fill('طابعة المكتب');
    await expect(page.getByText('طابعة المكتب · Canon PIXMA G3411')).toBeVisible();
    await page.getByRole('button', { name: 'رجوع' }).click();
    await expect(page.getByRole('radio', { name: /Canon PIXMA G3411/ })).toBeChecked();
    await page.getByRole('button', { name: 'التالي' }).click();
    await page.getByRole('button', { name: 'تم — ابدأ الاستخدام' }).click();

    await expect(page.getByRole('heading', { name: 'حالة الطابعة' })).toBeVisible();
    await expect(page.getByText('طابعة المكتب · Canon PIXMA G3411')).toBeVisible();
    await expect(page.getByText('لم تُسجَّل معايرة مقيسة بعد')).toBeVisible();
    const { printers, settings } = await hook(page);
    expect(settings.onboardingCompleted).toBe(true);
    expect(printers.savedPrinters).toEqual([
      expect.objectContaining({ profileId: 'canonPixmaG3411', nickname: 'طابعة المكتب' }),
    ]);
    expect(printers.activePrinterId).toBe(printers.savedPrinters[0]?.id);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'حالة الطابعة' })).toBeVisible();
    await expect(
      page
        .getByRole('main')
        .getByRole('link')
        .filter({ has: page.getByRole('heading', { level: 3 }) }),
    ).toHaveCount(7); // six modes (documents back since DOCS-2) plus the scanned-file section
    await expect(page.getByRole('heading', { name: 'مستندات ومستمسكات أخرى' })).toHaveCount(1);
    await shot(page, 's10', 'home-dashboard');
  });

  test('the dashboard resumes the newest project', async ({ page }) => {
    await openApp(page, '/library');
    await seedCards(page, {
      name: 'بطاقات الموظفين',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: null }],
    });
    await openApp(page, '/');
    const resume = page.getByRole('link', { name: /بطاقات الموظفين/ });
    await expect(resume).toBeVisible();
    await resume.click();
    await expect(page).toHaveURL(/#\/project\//);
  });

  test('the library sorts by recent, oldest and name', async ({ page }) => {
    await openApp(page, '/library');
    for (const name of ['Beta', 'Alpha']) {
      await seedCards(page, {
        name,
        mode: 'unifiedOnly',
        cards: [{ kind: 'unified', front: '#1c898f', back: null }],
      });
    }
    await openApp(page, '/library');
    const names = page.getByRole('link', { name: /^(Alpha|Beta)/ });
    await expect(names).toHaveText([/^Alpha/, /^Beta/]);
    await page.getByRole('radio', { name: 'الأقدم' }).check();
    await expect(names).toHaveText([/^Beta/, /^Alpha/]);
    await page.getByRole('radio', { name: 'الاسم' }).check();
    await expect(names).toHaveText([/^Alpha/, /^Beta/]);
  });

  test('a PIN lock covers the app after leaving and opens only with the right PIN', async ({
    page,
  }) => {
    await openApp(page, '/settings');
    const lockSwitch = page.getByRole('switch', { name: 'قفل التطبيق برمز الجهاز أو البصمة' });
    const usePin = page.getByRole('button', { name: 'استخدم رمزاً من 6 أرقام' });
    if (await usePin.isVisible()) await usePin.click();
    else await lockSwitch.click();
    await page.getByLabel('رمز القفل (6 أرقام)').fill('123456');
    await page.getByLabel('أعد إدخال الرمز').fill('123456');
    await page.getByRole('button', { name: 'حفظ الرمز وتفعيل القفل' }).click();
    await expect(lockSwitch).toBeChecked();
    // Turning the lock on never locks this session out.
    await expect(page.getByLabel('أدخل رمز القفل')).toBeHidden();
    expect((await hook(page)).settings.lockPinHash).toEqual(expect.any(String));

    await leaveAndReturn(page);
    const pin = page.getByLabel('أدخل رمز القفل');
    await expect(pin).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pin).toBeVisible();
    await shot(page, 's10', 'locked');
    await pin.fill('000000');
    await page.getByRole('button', { name: 'فتح', exact: true }).click();
    await expect(page.getByText('رمز غير صحيح.')).toBeVisible();
    await pin.fill('123456');
    await page.getByRole('button', { name: 'فتح', exact: true }).click();
    await expect(pin).toBeHidden();
    await expect(page.getByRole('heading', { name: 'الإعدادات', level: 1 })).toBeVisible();
  });

  test('LOCK-2: the cover is set synchronously on leaving, and an idle app locks itself', async ({
    page,
  }) => {
    await page.clock.install();
    await openApp(page, '/settings');
    // The class must be there inside the same task as the event: no React render in between.
    const coveredAtOnce = await page.evaluate(() => {
      window.dispatchEvent(new Event('pagehide'));
      return document.documentElement.classList.contains('privacy-cover');
    });
    expect(coveredAtOnce).toBe(true);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect
      .poll(() => page.evaluate(() => document.documentElement.classList.contains('privacy-cover')))
      .toBe(false);

    const usePin = page.getByRole('button', { name: 'استخدم رمزاً من 6 أرقام' });
    if (await usePin.isVisible()) await usePin.click();
    else await page.getByRole('switch', { name: 'قفل التطبيق برمز الجهاز أو البصمة' }).click();
    await page.getByLabel('رمز القفل (6 أرقام)').fill('123456');
    await page.getByLabel('أعد إدخال الرمز').fill('123456');
    await page.getByRole('button', { name: 'حفظ الرمز وتفعيل القفل' }).click();
    await page.getByLabel('القفل التلقائي عند عدم الاستخدام').selectOption('1');
    await expect.poll(async () => (await hook(page)).settings.privacyIdleLockMinutes).toBe(1);
    await expect(page.getByLabel('أدخل رمز القفل')).toBeHidden();
    await page.clock.fastForward('01:20');
    await expect(page.getByLabel('أدخل رمز القفل')).toBeVisible();
  });
});
