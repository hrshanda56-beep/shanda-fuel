import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// DEC-064 / migration 0130: "Talk to sales" enquiries, run as the real roles.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the sales enquiry tests.');

let sql: ReturnType<typeof postgres>;
const stamp = randomUUID().replaceAll('-', '').slice(0, 12);

async function asRole<T>(role: string, work: () => Promise<T>): Promise<T> {
  await sql.unsafe(`set role ${role}`);
  try {
    return await work();
  } finally {
    await sql.unsafe('reset role');
  }
}

const submit = (email: string, stations = '2-5') =>
  asRole(
    'app_runtime',
    () =>
      sql`select app.submit_sales_enquiry('Pat Buyer', 'Acme', ${email}, null, ${stations}, 'hello')`,
  );

describe('sales enquiries (DEC-064)', () => {
  beforeAll(() => {
    sql = postgres(databaseUrl, { max: 1, prepare: false });
  });
  afterAll(async () => {
    await sql.end();
  });

  it('lets the web role add an enquiry, with the email normalised', async () => {
    const email = `Add-${stamp}@Example.com`;
    await submit(email);
    const [row] = await sql<{ email: string; status: string }[]>`
      select email, status from platform.sales_enquiries where email = ${email.toLowerCase()}`;
    expect(row).toEqual({ email: email.toLowerCase(), status: 'NEW' });
  });

  it('refuses bad input in the database too', async () => {
    await expect(submit('nope')).rejects.toMatchObject({ code: '22023' });
    await expect(submit(`range-${stamp}@example.com`, '99')).rejects.toMatchObject({
      code: '22023',
    });
  });

  it('allows three per email per hour, then refuses the fourth', async () => {
    const email = `flood-${stamp}@example.com`;
    await submit(email);
    await submit(email);
    await submit(email);
    await expect(submit(email)).rejects.toMatchObject({ code: '54000' });
  });

  it('gives the web role no way to read, change or delete enquiries', async () => {
    await asRole('app_runtime', async () => {
      await expect(sql`select * from platform.sales_enquiries`).rejects.toMatchObject({
        code: '42501',
      });
      await expect(
        sql`update platform.sales_enquiries set status = 'CLOSED'`,
      ).rejects.toMatchObject({ code: '42501' });
      await expect(sql`delete from platform.sales_enquiries`).rejects.toMatchObject({
        code: '42501',
      });
      await expect(
        sql`select platform.handle_sales_enquiry(${randomUUID()}::uuid, 'CLOSED', 'me', '')`,
      ).rejects.toMatchObject({ code: '42501' });
    });
  });

  it('lets the operator mark an enquiry handled', async () => {
    const email = `handle-${stamp}@example.com`;
    await submit(email);
    const [found] = await sql<{ id: string }[]>`
      select id from platform.sales_enquiries where email = ${email}`;
    const id = found!.id;
    await sql`select platform.handle_sales_enquiry(${id}::uuid, 'CONTACTED', 'test operator', 'called')`;
    const [row] = await sql<{ status: string; handled_by: string }[]>`
      select status, handled_by from platform.sales_enquiries where id = ${id}`;
    expect(row).toEqual({ status: 'CONTACTED', handled_by: 'test operator' });
    await expect(
      sql`select platform.handle_sales_enquiry(${id}::uuid, 'NEW', 'test operator', '')`,
    ).rejects.toMatchObject({ code: '22023' });
  });
});
