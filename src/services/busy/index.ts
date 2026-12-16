/**
 * Which tabs are in the middle of something an app update would destroy (unsaved edits, a running
 * export). The update asks every other tab over a BroadcastChannel before it activates the new
 * worker, because activating reloads every open tab.
 */
const CHANNEL = 'tibaeati-busy';
const ANSWER_MS = 400;

let held = 0;
let channel: BroadcastChannel | undefined;

const open = (): BroadcastChannel | undefined => {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  channel ??= new BroadcastChannel(CHANNEL);
  return channel;
};

/** Marks this tab busy until the returned function runs. Use it as an effect cleanup. */
export function markBusy(): () => void {
  held += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held -= 1;
  };
}

export const isBusyHere = (): boolean => held > 0;

/** Answers other tabs' questions. Installed once at start-up. */
export function answerBusyQueries(): void {
  const ch = open();
  if (!ch) return;
  ch.addEventListener('message', (event: MessageEvent<unknown>) => {
    const data = event.data as { type?: string; id?: string } | null;
    if (data?.type === 'busy?' && held > 0) ch.postMessage({ type: 'busy', id: data.id });
  });
}

/**
 * True when any tab, this one included, reports busy within a short window. Without
 * BroadcastChannel only this tab can be checked.
 */
export async function anyTabBusy(): Promise<boolean> {
  if (held > 0) return true;
  if (typeof BroadcastChannel === 'undefined') return false;
  // A separate instance: a channel never receives its own messages, but the asker must hear replies.
  const asker = new BroadcastChannel(CHANNEL);
  const id = Math.random().toString(36).slice(2);
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        resolve(isBusyHere());
      }, ANSWER_MS);
      asker.addEventListener('message', (event: MessageEvent<unknown>) => {
        const data = event.data as { type?: string; id?: string } | null;
        if (data?.type === 'busy' && data.id === id) {
          clearTimeout(timer);
          resolve(true);
        }
      });
      asker.postMessage({ type: 'busy?', id });
    });
  } finally {
    asker.close();
  }
}
