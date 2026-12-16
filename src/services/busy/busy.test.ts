// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type * as Busy from './index';

type BusyModule = typeof Busy;

/** Two copies of the module stand for two tabs; they talk over a real BroadcastChannel. */
async function tab(): Promise<BusyModule> {
  vi.resetModules();
  return import('./index');
}

describe('busy handshake', () => {
  it('reports another tab busy until it releases', async () => {
    const editor = await tab();
    const settings = await tab();
    editor.answerBusyQueries();
    expect(await settings.anyTabBusy()).toBe(false);
    const release = editor.markBusy();
    expect(await settings.anyTabBusy()).toBe(true);
    release();
    release(); // releasing twice must not go negative
    expect(await settings.anyTabBusy()).toBe(false);
  });

  it('counts this tab too', async () => {
    const here = await tab();
    const release = here.markBusy();
    expect(await here.anyTabBusy()).toBe(true);
    release();
    expect(here.isBusyHere()).toBe(false);
  });
});

it('blocks updates when a task begins during the broadcast window', async () => {
  const here = await tab();
  const pending = here.anyTabBusy();
  const release = here.markBusy();
  expect(await pending).toBe(true);
  release();
});
