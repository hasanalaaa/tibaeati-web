import { expect, openApp, seedCards, test } from './fixtures';

interface Hook {
  storage: () => {
    projects: {
      get: (id: string) => Promise<
        | {
            cards: {
              frontImageFileName?: string;
              backImageFileName?: string;
              frontQuarterTurns: number;
              backQuarterTurns: number;
            }[];
          }
        | undefined
      >;
    };
  };
}

test.describe('@p1 EDIT-TURNS', () => {
  test('rotate a side, swap sides and duplicate a card from the card menu', async ({ page }) => {
    await openApp(page, '/');
    const id = await seedCards(page, {
      name: 'Turns',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: null }],
    });
    await openApp(page, `/project/${id}`);
    const card = page.locator('article').first();
    const cards = () =>
      page.evaluate(
        async (projectId) =>
          (
            await (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest
              .storage()
              .projects.get(projectId)
          )?.cards,
        id,
      );

    await card.getByRole('button', { name: 'تدوير ربع دورة' }).click();
    await expect(card.locator('img').locator('..')).toHaveAttribute('style', /rotate\(90deg\)/);
    await expect.poll(async () => (await cards())?.[0]?.frontQuarterTurns).toBe(1);
    // The turned image still covers the whole card box (aspect fill of the turned frame).
    const box = await card.locator('img').locator('../..').boundingBox();
    const img = await card.locator('img').boundingBox();
    expect(box && img).toBeTruthy();
    if (box && img) {
      expect(img.x).toBeLessThanOrEqual(box.x + 1);
      expect(img.y).toBeLessThanOrEqual(box.y + 1);
      expect(img.x + img.width).toBeGreaterThanOrEqual(box.x + box.width - 1);
      expect(img.y + img.height).toBeGreaterThanOrEqual(box.y + box.height - 1);
    }

    await card.getByRole('button', { name: /^خيارات / }).click();
    await page.getByRole('menuitem', { name: 'تبديل الوجه والظهر' }).click();
    await expect
      .poll(async () => {
        const c = (await cards())?.[0];
        return [c?.frontImageFileName === undefined, c?.backQuarterTurns];
      })
      .toEqual([true, 1]);

    await card.getByRole('button', { name: /^خيارات / }).click();
    await page.getByRole('menuitem', { name: 'تكرار البطاقة' }).click();
    await expect(page.locator('article')).toHaveCount(2);
    await expect.poll(async () => (await cards())?.map((c) => c.backQuarterTurns)).toEqual([1, 1]);
  });

  test('PRE-2: the same photo on both sides is caught and fixed in one tap', async ({ page }) => {
    await openApp(page, '/');
    const id = await seedCards(page, {
      name: 'Same',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: '#1c898f' }],
    });
    await openApp(page, `/project/${id}`);
    await expect(page.getByText('نفس الصورة على الوجهين')).toBeVisible();
    await page.getByRole('button', { name: 'احذف صورة الظهر' }).click();
    await expect(page.getByText('نفس الصورة على الوجهين')).toBeHidden();
    await expect
      .poll(async () =>
        page.evaluate(
          async (projectId) =>
            (
              await (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest
                .storage()
                .projects.get(projectId)
            )?.cards[0]?.backImageFileName,
          id,
        ),
      )
      .toBeUndefined();
  });
});
