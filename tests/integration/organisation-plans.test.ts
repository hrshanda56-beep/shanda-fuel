import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// DEC-064 / migration 0129: tiers and operator suspend/restore, run as the real roles.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the organisation plan tests.');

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

async function signUp(tag: string) {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const membershipId = randomUUID();
  const payload = JSON.stringify({
    eventId: randomUUID(),
    eventCode: 'ACCESS.ORGANISATION_SIGNUP_REQUESTED',
    requestId: randomUUID(),
    occurredAt: new Date().toISOString(),
    keyId: 'test',
    algorithm: 'hmac-sha256',
    signature: 'test-signature',
    tenantId,
    membershipId,
    actorId: userId,
    details: { actorType: 'HUMAN' },
  });
  await asRole('app_runtime', async () => {
    await sql`
      select app.create_self_service_organisation(
        ${tenantId}::uuid, ${userId}::uuid, ${membershipId}::uuid,
        ${'user_' + tag + stamp}, ${tag + '-' + stamp + '@example.com'}, 'Owner Person',
        ${'Plans ' + tag}, 'Plans Station', ${payload}::text::jsonb)`;
  });
  return { tenantId, userId, membershipId };
}

async function approve(tenantId: string) {
  await sql`select platform.decide_organisation_signup(${tenantId}::uuid, 'APPROVED', 'test operator', '')`;
}

async function canSeeTenant(ctx: { tenantId: string; userId: string; membershipId: string }) {
  await sql`select set_config('app.tenant_id', ${ctx.tenantId}, false),
                   set_config('app.actor_id', ${ctx.userId}, false),
                   set_config('app.membership_id', ${ctx.membershipId}, false)`;
  try {
    return await asRole('app_runtime', async () => {
      const rows = await sql<{ id: string }[]>`select id from app.tenants`;
      return rows.length;
    });
  } finally {
    await sql`reset app.tenant_id`;
    await sql`reset app.actor_id`;
    await sql`reset app.membership_id`;
  }
}

describe('organisation plans and operator controls (DEC-064)', () => {
  beforeAll(() => {
    sql = postgres(databaseUrl, { max: 1, prepare: false });
  });
  afterAll(async () => {
    await sql.end();
  });

  it('starts a self-service organisation on STARTER', async () => {
    const a = await signUp('start');
    const [row] = await sql<{ plan_key: string }[]>`
      select plan_key from app.tenants where id = ${a.tenantId}`;
    expect(row?.plan_key).toBe('STARTER');
  });

  it('refuses a plan change from a tenant session, even by an owner', async () => {
    const a = await signUp('selfup');
    await approve(a.tenantId);
    await sql`select set_config('app.tenant_id', ${a.tenantId}, false),
                     set_config('app.actor_id', ${a.userId}, false),
                     set_config('app.membership_id', ${a.membershipId}, false)`;
    try {
      await asRole('app_runtime', async () => {
        await expect(
          sql`update app.tenants set plan_key = 'UNLIMITED' where id = ${a.tenantId}`,
        ).rejects.toMatchObject({ code: '42501' });
      });
    } finally {
      await sql`reset app.tenant_id`;
      await sql`reset app.actor_id`;
      await sql`reset app.membership_id`;
    }
    const [row] = await sql<{ plan_key: string }[]>`
      select plan_key from app.tenants where id = ${a.tenantId}`;
    expect(row?.plan_key).toBe('STARTER');
  });

  it('keeps the operator functions out of reach of every runtime role', async () => {
    const id = randomUUID();
    for (const role of ['app_runtime', 'job_runtime', 'diagnostics_readonly']) {
      await asRole(role, async () => {
        await expect(
          sql`select platform.set_organisation_plan(${id}::uuid, 'GROUP', 'someone', '')`,
        ).rejects.toMatchObject({ code: '42501' });
        await expect(
          sql`select platform.suspend_organisation(${id}::uuid, 'someone', 'x')`,
        ).rejects.toMatchObject({ code: '42501' });
        await expect(
          sql`select platform.restore_organisation(${id}::uuid, 'someone')`,
        ).rejects.toMatchObject({ code: '42501' });
        await expect(sql`select * from platform.organisation_admin_log`).rejects.toMatchObject({
          code: '42501',
        });
      });
    }
  });

  it('lets the operator change the plan and logs it', async () => {
    const a = await signUp('plan');
    await sql`select platform.set_organisation_plan(${a.tenantId}::uuid, 'GROWTH', 'test operator', 'upgraded')`;
    const [row] = await sql<{ plan_key: string }[]>`
      select plan_key from app.tenants where id = ${a.tenantId}`;
    expect(row?.plan_key).toBe('GROWTH');
    const log = await sql<{ action: string; detail: string }[]>`
      select action, detail from platform.organisation_admin_log where tenant_id = ${a.tenantId}`;
    expect(log).toEqual([{ action: 'PLAN_CHANGED', detail: 'STARTER -> GROWTH: upgraded' }]);
    await expect(
      sql`select platform.set_organisation_plan(${a.tenantId}::uuid, 'FREE', 'test operator', '')`,
    ).rejects.toMatchObject({ code: '22023' });
  });

  it('suspend removes access and restore brings back only who was suspended', async () => {
    const a = await signUp('susp');
    await approve(a.tenantId);
    expect(await canSeeTenant(a)).toBe(1);

    const [moved] = await sql<{ count: number }[]>`
      select platform.suspend_organisation(${a.tenantId}::uuid, 'test operator', 'unpaid') as count`;
    expect(Number(moved?.count)).toBe(1);
    expect(await canSeeTenant(a)).toBe(0);
    await expect(
      sql`select platform.suspend_organisation(${a.tenantId}::uuid, 'test operator', 'again')`,
    ).rejects.toMatchObject({ code: 'P0001' });

    await sql`select platform.restore_organisation(${a.tenantId}::uuid, 'test operator')`;
    expect(await canSeeTenant(a)).toBe(1);
    const log = await sql<{ action: string }[]>`
      select action from platform.organisation_admin_log
      where tenant_id = ${a.tenantId} order by done_at, action`;
    expect(log.map((r) => r.action).sort()).toEqual(['RESTORED', 'SUSPENDED']);
  });

  it('refuses new working access in a suspended organisation until it is restored', async () => {
    const a = await signUp('susp2');
    await approve(a.tenantId);
    await sql`select platform.suspend_organisation(${a.tenantId}::uuid, 'test operator', 'unpaid')`;
    const late = randomUUID();
    const lateUser = randomUUID();
    await sql`insert into app.users (id, name, email, email_verified)
              values (${lateUser}, 'Late Person', ${'late-' + stamp + '@example.com'}, true)`;
    await expect(
      sql`insert into app.memberships (id, tenant_id, identity_id, status)
          values (${late}, ${a.tenantId}, ${lateUser}, 'ACTIVE')`,
    ).rejects.toMatchObject({ code: '42501' });
    await sql`insert into app.memberships (id, tenant_id, identity_id, status)
              values (${late}, ${a.tenantId}, ${lateUser}, 'INVITED')`;
    await expect(
      sql`update app.memberships set status = 'ACTIVE' where id = ${late}`,
    ).rejects.toMatchObject({ code: '42501' });

    await sql`select platform.restore_organisation(${a.tenantId}::uuid, 'test operator')`;
    expect(await canSeeTenant(a)).toBe(1);
    const activated =
      await sql`update app.memberships set status = 'ACTIVE' where id = ${late} returning id`;
    expect(activated.length).toBe(1);
  });

  it('does not reactivate someone who was deactivated before the suspension', async () => {
    const a = await signUp('keepoff');
    await approve(a.tenantId);
    const other = randomUUID();
    const otherUser = randomUUID();
    await sql`insert into app.users (id, name, email, email_verified)
              values (${otherUser}, 'Off Person', ${'off-' + stamp + '@example.com'}, true)`;
    await sql`insert into app.memberships (id, tenant_id, identity_id, status)
              values (${other}, ${a.tenantId}, ${otherUser}, 'DISABLED')`;
    await sql`select platform.suspend_organisation(${a.tenantId}::uuid, 'test operator', 'x')`;
    await sql`select platform.restore_organisation(${a.tenantId}::uuid, 'test operator')`;
    const [row] = await sql<
      { status: string }[]
    >`select status from app.memberships where id = ${other}`;
    expect(row?.status).toBe('DISABLED');
  });
});
