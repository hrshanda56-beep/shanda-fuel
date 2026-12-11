import 'server-only';
import { sql } from 'drizzle-orm';
import { getDatabase } from './client';

/**
 * Whether access lookups use the one-round-trip snapshot (`app.read_navigation_context`).
 *
 * - `CONSOLIDATED_CONTEXT_READS=1`: always on (the original switch).
 * - `CONSOLIDATED_CONTEXT_READS=0`: always off (the kill switch).
 * - unset: on only once the database carries migration 0135's version of the function, which
 *   returns exactly the rows the default path returns (stations being set up, the slug). Against
 *   migration 0034's older version it stays off, so the order of deploy and migration never
 *   changes what anyone sees.
 *
 * The check reads the system catalogue once per server instance and again every ten minutes;
 * a failed check counts as "off" and is retried after a minute.
 */
const CONFIRMED_MS = 10 * 60_000;
const RETRY_MS = 60_000;

type Check = { until: number; answer: Promise<boolean> };
let check: Check | undefined;

export async function consolidatedContextReads(
  read: () => Promise<boolean> = databaseHasParitySnapshot,
  now: () => number = Date.now,
): Promise<boolean> {
  const setting = process.env.CONSOLIDATED_CONTEXT_READS;
  if (setting === '1') return true;
  if (setting !== undefined && setting !== '') return false;
  const time = now();
  if (!check || check.until <= time) {
    const answer = read().catch(() => false);
    check = { until: time + RETRY_MS, answer };
    void answer.then((value) => {
      if (value && check?.answer === answer) check.until = time + CONFIRMED_MS;
    });
  }
  return check.answer;
}

/** For tests: forget the last catalogue check. */
export function forgetConsolidatedContextReadsCheck() {
  check = undefined;
}

async function databaseHasParitySnapshot(): Promise<boolean> {
  const rows = await getDatabase().execute<{ parity: boolean }>(sql`
    select coalesce(bool_or(p.prosrc like '%station_status%'), false) as parity
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'read_navigation_context'
  `);
  return rows[0]?.parity === true;
}
