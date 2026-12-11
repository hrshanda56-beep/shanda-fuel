/**
 * Saving behind the screen, so a guided flow moves to its next question the moment Continue is
 * pressed instead of waiting for the server.
 *
 * Saves run one at a time, in the order they were asked for, so each one starts from the version
 * the one before it left. When a save fails, the saves already waiting behind it are dropped: they
 * would only send the same answers again. A later `run` starts afresh. Anything that must see every
 * answer stored first (submitting, leaving the flow, a command that checks the version) awaits
 * `flush`, which also says whether the last save worked.
 *
 * The task decides what failure means and shows it; the queue only keeps the order.
 */
export type SaveQueue = {
  /** Queues a save. The task resolves to true when it saved (or had nothing to save). */
  run(task: () => Promise<boolean>): void;
  /** Resolves once every queued save has finished: true when the last one worked. */
  flush(): Promise<boolean>;
  /** How many saves are queued or running. */
  readonly pending: number;
};

export function createSaveQueue(onPendingChange?: (pending: number) => void): SaveQueue {
  let tail: Promise<void> = Promise.resolve();
  let pending = 0;
  let epoch = 0;
  let lastOk = true;

  const changed = () => onPendingChange?.(pending);

  return {
    run(task) {
      const queuedIn = epoch;
      pending += 1;
      changed();
      tail = tail.then(async () => {
        try {
          // A save before this one failed: this one would only repeat it.
          if (queuedIn !== epoch) return;
          let ok = false;
          try {
            ok = await task();
          } catch {
            ok = false;
          }
          lastOk = ok;
          if (!ok) epoch += 1;
        } finally {
          pending -= 1;
          changed();
        }
      });
    },
    async flush() {
      // A save queued while waiting is waited for too.
      let seen: Promise<void> | undefined;
      while (seen !== tail) {
        seen = tail;
        await seen;
      }
      return lastOk;
    },
    get pending() {
      return pending;
    },
  };
}
