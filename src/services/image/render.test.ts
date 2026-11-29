// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

// Main-thread fallback (no Worker/OffscreenCanvas in node); each job waits until released.
const order: string[] = [];
const gates = new Map<string, () => void>();
vi.mock('./scanOps', () => ({
  executeScan: (job: { blob: { name: string } }) =>
    new Promise((resolve) => {
      order.push(job.blob.name);
      gates.set(job.blob.name, () => {
        resolve({ sharpness: 1 });
      });
    }),
}));

const { scanQuality } = await import('./render');
const blob = (name: string) => ({ name }) as unknown as Blob;
const release = async (name: string) => {
  await vi.waitFor(() => {
    expect(gates.has(name)).toBe(true);
  });
  gates.get(name)?.();
};

describe('render scheduler', () => {
  it('runs interactive jobs before queued bulk jobs and drops cancelled ones', async () => {
    const first = scanQuality(blob('bulk-1'), { lane: 'bulk' });
    const bulk2 = scanQuality(blob('bulk-2'), { lane: 'bulk' });
    const controller = new AbortController();
    const cancelled = scanQuality(blob('cancelled'), { signal: controller.signal });
    const urgent = scanQuality(blob('urgent'));
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });

    await release('bulk-1');
    await first;
    await release('urgent');
    await urgent;
    await release('bulk-2');
    await bulk2;
    expect(order).toEqual(['bulk-1', 'urgent', 'bulk-2']);
  });

  it('rejects at once when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(scanQuality(blob('never'), { signal: controller.signal })).rejects.toThrow();
    expect(order).not.toContain('never');
  });
});
