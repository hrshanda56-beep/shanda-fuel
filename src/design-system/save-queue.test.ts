import { describe, expect, it } from 'vitest';
import { createSaveQueue } from './save-queue';

function deferred() {
  let resolve!: (ok: boolean) => void;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('save queue', () => {
  it('runs saves one at a time, in order', async () => {
    const queue = createSaveQueue();
    const order: string[] = [];
    const first = deferred();
    queue.run(async () => {
      order.push('first started');
      const ok = await first.promise;
      order.push('first done');
      return ok;
    });
    queue.run(async () => {
      order.push('second started');
      return true;
    });
    await Promise.resolve();
    expect(order).toEqual(['first started']);
    expect(queue.pending).toBe(2);
    first.resolve(true);
    expect(await queue.flush()).toBe(true);
    expect(order).toEqual(['first started', 'first done', 'second started']);
    expect(queue.pending).toBe(0);
  });

  it('drops the saves waiting behind a failed one, and starts afresh after', async () => {
    const queue = createSaveQueue();
    const ran: string[] = [];
    queue.run(async () => {
      ran.push('a');
      return false;
    });
    queue.run(async () => {
      ran.push('b');
      return true;
    });
    expect(await queue.flush()).toBe(false);
    expect(ran).toEqual(['a']);
    queue.run(async () => {
      ran.push('c');
      return true;
    });
    expect(await queue.flush()).toBe(true);
    expect(ran).toEqual(['a', 'c']);
  });

  it('treats a thrown error as a failed save', async () => {
    const queue = createSaveQueue();
    queue.run(async () => {
      throw new Error('offline');
    });
    expect(await queue.flush()).toBe(false);
  });

  it('waits for a save queued while flushing', async () => {
    const queue = createSaveQueue();
    const ran: string[] = [];
    queue.run(async () => {
      ran.push('a');
      queue.run(async () => {
        ran.push('b');
        return true;
      });
      return true;
    });
    await queue.flush();
    expect(ran).toEqual(['a', 'b']);
  });

  it('reports how many saves are waiting', async () => {
    const counts: number[] = [];
    const queue = createSaveQueue((pending) => counts.push(pending));
    queue.run(async () => true);
    queue.run(async () => true);
    await queue.flush();
    expect(counts).toEqual([1, 2, 1, 0]);
  });
});
