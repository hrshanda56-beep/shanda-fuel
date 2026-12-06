import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// DEC-065 / migration 0132: an owner switches their own plan, run as the real roles.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the owner plan change tests.');

let sql: ReturnType<typeof postgres>;
const stamp = randomUUID().replaceAll('-', '').slice(0, 12);

type Ctx = { tenantId: string; userId: string; membershipId: string };

async function signUp(tag: string): Promise<Ctx> {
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
  await sql.unsafe('set role app_runtime');
  try {
    await sql`
      select app.create_self_service_organisation(
        ${tenantId}::uuid, ${userId}::uuid, ${membershipId}::uuid,
        ${'user_' + tag + stamp}, ${tag + '-' + stamp + '@example.com'}, 'Owner Person',
        ${'Own plan ' + tag}, 'Plan Station', ${payload}::text::jsonb)`;
  } finally {
    await sql.unsafe('reset role');
  }
  await sql`select platform.decide_organisation_signup(${tenantId}::uuid, 'APPROVED', 'test operator', '')`;
  return { tenantId, userId, membershipId };
}

/** Runs as the app does: runtime role, with the session's tenant and membership set. */
async function asMember<T>(ctx: Ctx, work: () => Promise<T>): Promise<T> {
  await sql`select set_config('app.tenant_id', ${ctx.tenantId}, false),
                   set_config('app.actor_id', ${ctx.userId}, false),
                   set_config('app.membership_id', ${ctx.membershipId}, false)`;
  await sql.unsafe('set role app_runtime');
  try {
    return await work();
  } finally {
    await sql.unsafe('reset role');
    await sql`reset app.tenant_id`;
    await sql`reset app.actor_id`;
    await sql`reset app.membership_id`;
  }
}

const change = (ctx: Ctx, plan: string) =>
  asMember(ctx, async () => {
    const rows = await sql<{ r: { changed: boolean; from: string; to: string } }[]>`
      select app.change_own_organisation_plan(${plan}) as r`;
    return rows[0]!.r;
  });

const planOf = async (tenantId: string) =>
  (await sql<{ plan_key: string }[]>`select plan_key from app.tenants where id = ${tenantId}`)[0]!
    .plan_key;

describe('owner self-service plan change (DEC-065)', () => {
  beforeAll(() => {
    sql = postgres(databaseUrl, { max: 1, prepare: false });
  });
  afterAll(async () => {
    await sql.end();
  });

  it('lets the owner upgrade now and records it for invoicing', async () => {
    const a = await signUp('up');
    expect(await change(a, 'GROWTH')).toEqual({ changed: true, from: 'STARTER', to: 'GROWTH' });
    expect(await planOf(a.tenantId)).toBe('GROWTH');
    const log = await sql<{ action: string; detail: string; invoiced_at: Date | null }[]>`
      select action, detail, invoiced_at from platform.organisation_admin_log
       where tenant_id = ${a.tenantId}`;
    expect(log).toEqual([
      { action: 'PLAN_CHANGED_BY_OWNER', detail: 'STARTER -> GROWTH', invoiced_at: null },
    ]);
  });

  it('is a no-op on the plan they already have', async () => {
    const a = await signUp('same');
    expect(await change(a, 'STARTER')).toEqual({ changed: false, from: 'STARTER', to: 'STARTER' });
  });

  it('refuses UNLIMITED and unknown plans', async () => {
    const a = await signUp('nolim');
    await expect(change(a, 'UNLIMITED')).rejects.toMatchObject({ code: '22023' });
    await expect(change(a, 'FREE')).rejects.toMatchObject({ code: '22023' });
    expect(await planOf(a.tenantId)).toBe('STARTER');
  });

  it('refuses to leave UNLIMITED: that plan is arranged by the operator', async () => {
    const a = await signUp('fromlim');
    await sql`select platform.set_organisation_plan(${a.tenantId}::uuid, 'UNLIMITED', 'test operator', '')`;
    await expect(change(a, 'STARTER')).rejects.toMatchObject({ code: '42501' });
    expect(await planOf(a.tenantId)).toBe('UNLIMITED');
  });

  it('refuses a smaller plan the organisation has outgrown, then allows it once it fits', async () => {
    const a = await signUp('down');
    await change(a, 'GROWTH');
    // A second station: fine on GROWTH, too many for STARTER.
    await sql`
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, timezone, status)
      select ${randomUUID()}::uuid, tenant_id, legal_entity_id, 'EXTRA-' || ${stamp.slice(0, 4)}, 'Second', timezone, 'ONBOARDING'
        from app.stations where tenant_id = ${a.tenantId} limit 1`;
    await expect(change(a, 'STARTER')).rejects.toMatchObject({ code: 'P0001' });
    expect(await planOf(a.tenantId)).toBe('GROWTH');
    await sql`update app.stations set status = 'ARCHIVED' where tenant_id = ${a.tenantId} and code like 'EXTRA-%'`;
    expect(await change(a, 'STARTER')).toMatchObject({ changed: true, to: 'STARTER' });
  });

  it('refuses a member who is not an owner', async () => {
    const a = await signUp('notowner');
    await sql`update app.membership_role_assignments set role_code = 'ADMINISTRATOR'
               where tenant_id = ${a.tenantId} and membership_id = ${a.membershipId}`;
    await expect(change(a, 'GROWTH')).rejects.toMatchObject({ code: '42501' });
    expect(await planOf(a.tenantId)).toBe('STARTER');
  });

  it('refuses a session with no organisation, and an owner of another organisation', async () => {
    const a = await signUp('victim');
    const b = await signUp('other');
    await expect(
      (async () => {
        await sql.unsafe('set role app_runtime');
        try {
          await sql`select app.change_own_organisation_plan('GROWTH')`;
        } finally {
          await sql.unsafe('reset role');
        }
      })(),
    ).rejects.toMatchObject({ code: '42501' });
    // b's owner session pointed at a's organisation must not work.
    await expect(
      asMember(
        { tenantId: a.tenantId, userId: b.userId, membershipId: b.membershipId },
        () => sql`select app.change_own_organisation_plan('GROWTH')`,
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await planOf(a.tenantId)).toBe('STARTER');
  });

  it('refuses a suspended organisation', async () => {
    const a = await signUp('susp');
    await sql`select platform.suspend_organisation(${a.tenantId}::uuid, 'test operator', 'test')`;
    await expect(change(a, 'GROWTH')).rejects.toMatchObject({ code: '42501' });
  });

  it('keeps the function away from roles that are not the app', async () => {
    await sql.unsafe('set role diagnostics_readonly');
    try {
      await expect(sql`select app.change_own_organisation_plan('GROWTH')`).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await sql.unsafe('reset role');
    }
  });
});
