import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  consolidatedContextReads,
  forgetConsolidatedContextReadsCheck,
} from './consolidated-context-reads';

vi.mock('./client', () => ({ getDatabase: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  forgetConsolidatedContextReadsCheck();
});

describe('consolidatedContextReads', () => {
  it('follows an explicit setting without asking the database', async () => {
    const read = vi.fn(async () => true);
    vi.stubEnv('CONSOLIDATED_CONTEXT_READS', '1');
    await expect(consolidatedContextReads(read)).resolves.toBe(true);
    vi.stubEnv('CONSOLIDATED_CONTEXT_READS', '0');
    await expect(consolidatedContextReads(read)).resolves.toBe(false);
    expect(read).not.toHaveBeenCalled();
  });

  it('when unset, turns on only for the 0135 snapshot and remembers the answer', async () => {
    vi.stubEnv('CONSOLIDATED_CONTEXT_READS', '');
    let time = 0;
    const read = vi.fn(async () => true);
    await expect(consolidatedContextReads(read, () => time)).resolves.toBe(true);
    time = 9 * 60_000;
    await expect(consolidatedContextReads(read, () => time)).resolves.toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    time = 11 * 60_000;
    await consolidatedContextReads(read, () => time);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('stays off against the older snapshot or a failed check, and checks again after a minute', async () => {
    vi.stubEnv('CONSOLIDATED_CONTEXT_READS', '');
    let time = 0;
    const older = vi.fn(async () => false);
    await expect(consolidatedContextReads(older, () => time)).resolves.toBe(false);
    time = 30_000;
    await consolidatedContextReads(older, () => time);
    expect(older).toHaveBeenCalledTimes(1);

    time = 61_000;
    const failing = vi.fn(async () => {
      throw new Error('unavailable');
    });
    await expect(consolidatedContextReads(failing, () => time)).resolves.toBe(false);
    time = 123_000;
    const applied = vi.fn(async () => true);
    await expect(consolidatedContextReads(applied, () => time)).resolves.toBe(true);
  });
});
