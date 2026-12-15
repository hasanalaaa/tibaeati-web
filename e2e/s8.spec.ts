import { expect, imageFile, openApp, projectCount, shot, test } from './fixtures';

test.describe('@s8 CSV batch', () => {
  test('a 3-row CSV becomes 3 cards with text and QR overlays', async ({ page }) => {
    await openApp(page, '/mode/unifiedOnly');
    await page.getByRole('button', { name: 'استيراد من CSV' }).first().click();
    const sheet = page.getByRole('dialog');
    await sheet.locator('input[type=file][accept*="csv"]').setInputFiles({
      name: 'staff.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,id\nأحمد,ID-1\nزينب,ID-2\nعلي,ID-3\n', 'utf8'),
    });
    await expect(sheet.getByText('تمت قراءة الملف: الصفوف 3 × الأعمدة 2.')).toBeVisible();
    await sheet.getByLabel('نص الوجه المتغير (اختياري)').fill('{name} · {seq:0004}');
    await sheet.getByLabel('رمز QR (اختياري)').fill('{qr:{name}|{id}}');
    await sheet
      .locator('input[type=file][accept="image/*,application/pdf"]')
      .first()
      .setInputFiles(await imageFile(page, '#0f766e'));
    await sheet.getByRole('button', { name: /توليد مشروع الدفعة/ }).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('article')).toHaveCount(3);
    await expect.poll(() => projectCount(page)).toBe(1);
    await page.getByRole('button', { name: /توليد/ }).last().click();
    await expect(page.getByRole('heading', { name: 'المعاينة النهائية', level: 1 })).toBeVisible();
    await expect(page.locator('section[aria-labelledby="pages-title"] li')).toHaveCount(2);
    await page.waitForTimeout(1500);
    await shot(page, 's8', 'batch-preview');
  });

  test('rows pasted from a spreadsheet preview per row and flag blank fields (BATCH-2)', async ({
    page,
  }) => {
    await openApp(page, '/mode/unifiedOnly');
    await page.getByRole('button', { name: 'استيراد من CSV' }).first().click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel(/الصق الصفوف من Excel/).fill('name\tid\nAli, Hasan\t7\n\t8\nZainab\t9');
    await sheet.getByRole('button', { name: 'استخدم الصفوف الملصوقة' }).click();
    await expect(sheet.getByText('تمت قراءة الملف: الصفوف 3 × الأعمدة 2.')).toBeVisible();
    await sheet.getByLabel('نص الوجه المتغير (اختياري)').fill('{name} · {id}');
    await expect(sheet.getByText('Ali, Hasan · 7')).toBeVisible();
    await sheet.getByLabel('معاينة الصف رقم').fill('3');
    await expect(sheet.getByText('Zainab · 9')).toBeVisible();
    await expect(sheet.getByText(/في 1 من الصفوف حقل مستخدَم فارغ \(الصفوف: 2\)/)).toBeVisible();
  });
});
