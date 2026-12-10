/**
 * ONE-OFF. Removes the junk $99,999,999,999,999 payment saved by mistake during QA on customer
 * City Council Fleet (44a2f799-f01d-4a73-b128-34cd011932c9). LOCAL DEVELOPMENT DATABASE ONLY.
 *
 *   pnpm exec tsx scripts/qa-cleanup/remove-junk-payment.ts            (dry run: prints, deletes nothing)
 *   pnpm exec tsx scripts/qa-cleanup/remove-junk-payment.ts --confirm  (deletes, in one transaction)
 *
 * It refuses to run unless the database host is localhost, 127.0.0.1 or ::1. It selects the payment
 * by customer and amount and expects exactly 1 row. It then finds every row that points at it
 * (ledger details, the saved command answer, the activity-log event), prints them, and removes
 * them together. If any count differs from what is expected the whole transaction is rolled back.
 * The customer's balance is not stored anywhere: it is worked out from the ledger, so removing the
 * entry puts it right. Needs DATABASE_DIRECT_URL (a local owner connection) in the environment.
 */
import 'dotenv/config';

import postgres from 'postgres';

const CUSTOMER_ID = '44a2f799-f01d-4a73-b128-34cd011932c9';
const AMOUNT = '99999999999999.00';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function localUrl(): string {
  const url = process.env.DATABASE_DIRECT_URL;
  if (!url) throw new Error('DATABASE_DIRECT_URL is required (a local connection).');
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing to run: the database host is "${host}", not localhost. This script is for local development data only.`,
    );
  }
  return url;
}

type Sql = postgres.Sql | postgres.TransactionSql;

async function balance(sql: Sql, accountId: string): Promise<string> {
  const [row] = await sql<{ owed: string }[]>`
    select coalesce(sum(case when direction = 'INCREASE' then amount else -amount end), 0)::text as owed
      from app.customer_ledger_entries where account_id = ${accountId}`;
  return row?.owed ?? '0';
}

async function main(): Promise<void> {
  const confirmed = process.argv.includes('--confirm');
  const sql = postgres(localUrl(), { max: 1 });
  try {
    const payments = await sql<
      { id: string; account_id: string; source_id: string; amount: string; created_at: Date }[]
    >`
      select id, account_id, source_id, amount::text, created_at
        from app.customer_ledger_entries
       where customer_id = ${CUSTOMER_ID} and entry_type = 'CUSTOMER_PAYMENT' and amount = ${AMOUNT}`;
    process.stdout.write(`Payments found: ${payments.length}\n`);
    for (const row of payments) {
      process.stdout.write(
        `  ${row.id}  amount ${row.amount}  saved ${row.created_at.toISOString()}\n`,
      );
    }
    if (payments.length !== 1) {
      throw new Error(`Stopping: expected exactly 1 payment, found ${payments.length}.`);
    }
    const payment = payments[0]!;

    const details = await sql`
      select id from app.customer_ledger_entry_details where ledger_entry_id = ${payment.id}`;
    const answers = await sql`
      select id, command_type from app.forecourt_idempotency_records
       where result_payload::text like ${'%' + payment.id + '%'}`;
    const events = await sql`
      select id, event_code from platform.security_events
       where event_code = 'CUSTOMER.PAYMENT_POSTED' and details::text like ${'%' + payment.id + '%'}`;
    const reversals = await sql`
      select id from app.customer_ledger_entries where reversal_of_entry_id = ${payment.id}`;
    process.stdout.write(
      `Rows that point at it: ledger details ${details.length}, saved command answers ${answers.length}, ` +
        `activity-log events ${events.length}, reversals ${reversals.length}.\n`,
    );
    if (reversals.length !== 0)
      throw new Error('Stopping: the payment has been reversed; look at it by hand.');
    if (answers.length !== 1 || events.length !== 1) {
      throw new Error(
        'Stopping: expected exactly 1 saved command answer and 1 activity-log event.',
      );
    }
    const before = await balance(sql, payment.account_id);
    process.stdout.write(
      `Balance on this account before (amount owed; negative = overpaid): ${before}\n`,
    );
    if (!confirmed) {
      process.stdout.write(
        'Dry run. Nothing was deleted. Run again with --confirm to delete them.\n',
      );
      return;
    }
    await sql.begin(async (tx) => {
      const d =
        await tx`delete from app.customer_ledger_entry_details where ledger_entry_id = ${payment.id} returning id`;
      const a =
        await tx`delete from app.forecourt_idempotency_records where id = ${answers[0]!.id} returning id`;
      const e =
        await tx`delete from platform.security_events where id = ${events[0]!.id} returning id`;
      const p =
        await tx`delete from app.customer_ledger_entries where id = ${payment.id} returning id`;
      if (p.length !== 1 || a.length !== 1 || e.length !== 1 || d.length !== details.length) {
        throw new Error('A row count differed from what was expected; nothing was changed.');
      }
      process.stdout.write(
        `Deleted: 1 payment, ${d.length} ledger detail row(s), 1 saved command answer, 1 activity-log event.\n`,
      );
      process.stdout.write(
        `Balance on this account after (amount owed; negative = overpaid): ${await balance(tx, payment.account_id)}\n`,
      );
    });
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
