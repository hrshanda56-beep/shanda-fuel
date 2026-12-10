import { afterEach, describe, expect, it, vi } from 'vitest';

import { bellKey, forgetBell, FRESH_MS, loadBell, readFreshBell } from './notifications-cache';

const page = (title: string) => ({ items: [{ id: title, title, href: '/' }], more: 0 });
const key = bellKey({ tenantId: 't1', stationId: 's1', page: 1 });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('notifications bell shared answer', () => {
  afterEach(() => forgetBell());

  it('keys by organisation, station and page', () => {
    expect(bellKey({ tenantId: 't1', stationId: 's1', page: 1 })).not.toBe(
      bellKey({ tenantId: 't1', stationId: 's2', page: 1 }),
    );
    expect(bellKey({ tenantId: 't1', page: 1 })).not.toBe(bellKey({ tenantId: 't1', page: 2 }));
  });

  it('lets the loading-screen bell and the page bell share one request', async () => {
    const pending = deferred<ReturnType<typeof page>>();
    const fetchPage = vi.fn(() => pending.promise);
    const first = loadBell(key, fetchPage);
    const second = loadBell(key, fetchPage, { force: true });
    pending.resolve(page('a'));
    await expect(first).resolves.toEqual(page('a'));
    await expect(second).resolves.toEqual(page('a'));
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('reuses a fresh answer on the next page and asks again once it is old', async () => {
    let clock = 1_000;
    const now = () => clock;
    const fetchPage = vi.fn(async () => page(`at ${clock}`));
    await loadBell(key, fetchPage, { now });
    clock += FRESH_MS - 1;
    await expect(loadBell(key, fetchPage, { now })).resolves.toEqual(page('at 1000'));
    expect(readFreshBell(key, clock)).toEqual(page('at 1000'));
    expect(fetchPage).toHaveBeenCalledTimes(1);

    clock += 1;
    expect(readFreshBell(key, clock)).toBeUndefined();
    await loadBell(key, fetchPage, { now });
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('asks again when forced, as opening the bell does', async () => {
    const fetchPage = vi.fn(async () => page('a'));
    await loadBell(key, fetchPage);
    await loadBell(key, fetchPage, { force: true });
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good answer when a refresh fails', async () => {
    let clock = 0;
    const now = () => clock;
    await loadBell(key, async () => page('good'), { now });
    await expect(
      loadBell(key, () => Promise.reject(new Error('down')), { force: true, now }),
    ).rejects.toThrow('down');
    expect(readFreshBell(key, clock)).toEqual(page('good'));
  });

  it('forgets everything at sign-out, including a request still in flight', async () => {
    await loadBell(key, async () => page('first person'));
    const pending = deferred<ReturnType<typeof page>>();
    const other = bellKey({ tenantId: 't1', stationId: 's2', page: 1 });
    const inFlight = loadBell(other, () => pending.promise);

    forgetBell();
    pending.resolve(page('late'));
    await inFlight;

    expect(readFreshBell(key)).toBeUndefined();
    expect(readFreshBell(other)).toBeUndefined();
  });
});
