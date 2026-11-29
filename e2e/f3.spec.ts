import { expect, openApp, test } from './fixtures';

interface Hook {
  syntheticImage: (color: string, w: number, h: number) => Promise<Blob>;
  render: {
    enhanceImage: (b: Blob, e: object, o?: { signal?: AbortSignal }) => Promise<Blob>;
    scanQuality: (b: Blob) => Promise<unknown>;
  };
}

test.describe('@f3 render scheduler', () => {
  test('cancelling a running job replaces the worker and later jobs still run', async ({
    page,
  }) => {
    await openApp(page, '/');
    const outcome = await page.evaluate(async () => {
      const hook = (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest;
      const big = await hook.syntheticImage('#1c898f', 4000, 3000);
      const small = await hook.syntheticImage('#d97706', 400, 300);
      const controller = new AbortController();
      const steps = { levels: true, sharpen: 1, denoise: true, noiseSigma: 5, preset: 'none' };
      const running = hook.render.enhanceImage(big, steps, { signal: controller.signal });
      setTimeout(() => {
        controller.abort();
      }, 30);
      const cancelled = await running.then(
        () => 'finished',
        (e: unknown) => (e instanceof Error ? e.name : 'other'),
      );
      const after = await hook.render.scanQuality(small);
      return { cancelled, afterOk: typeof after === 'object' && after !== null };
    });
    expect(outcome).toEqual({ cancelled: 'AbortError', afterOk: true });
  });
});
