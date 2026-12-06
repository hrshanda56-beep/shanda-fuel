import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// DEC-060 / migration 0126: a person with a verified email creates their own organisation.
// The checks below are the security properties the release depends on, run as the real roles.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the self-service signup tests.');

let sql: ReturnType<typeof postgres>;
const stamp = randomUUID().replaceAll('-', '').slice(0, 12);

function event(tenantId: string, membershipId: string, userId: string, overrides = {}) {
  return {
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
    ...overrides,
  };
}

async function asRole<T>(role: string, work: () => Promise<T>): Promise<T> {
  await sql.unsafe(`set role ${role}`);
  try {
    return await work();
  } finally {
    await sql.unsafe('reset role');
  }
}

async function signUp(
  clerkId: string,
  email: string,
  name: string,
  eventOverrides = {},
  stationName = 'First Station',
) {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const membershipId = randomUUID();
  const payload = JSON.stringify(event(tenantId, membershipId, userId, eventOverrides));
  await asRole('app_runtime', async () => {
    await sql`
      select app.create_self_service_organisation(
        ${tenantId}::uuid, ${userId}::uuid, ${membershipId}::uuid,
        ${clerkId}, ${email}, 'Owner Person', ${name}, ${stationName}, ${payload}::text::jsonb)`;
  });
  return { tenantId, userId, membershipId };
}

async function visibleTenants(ctx: { tenantId: string; userId: string; membershipId: string }) {
  await sql`select set_config('app.tenant_id', ${ctx.tenantId}, false),
                   set_config('app.actor_id', ${ctx.userId}, false),
                   set_config('app.membership_id', ${ctx.membershipId}, false),
                   set_config('app.active_membership_check_key', '', false)`;
  try {
    return await asRole('app_runtime', async () => {
      const tenants = await sql<{ id: string }[]>`select id from app.tenants`;
      const memberships = await sql<{ id: string }[]>`select id from app.memberships`;
      const grants = await sql<{ id: string }[]>`select id from app.membership_role_assignments`;
      return {
        tenants: tenants.map((r) => r.id),
        memberships: memberships.map((r) => r.id),
        grants: grants.length,
      };
    });
  } finally {
    await sql`reset app.tenant_id`;
    await sql`reset app.actor_id`;
    await sql`reset app.membership_id`;
    await sql`select set_config('app.active_membership_check_key', '', false)`;
  }
}

describe('self-service organisation signup (DEC-060)', () => {
  beforeAll(() => {
    sql = postgres(databaseUrl, { max: 1, prepare: false });
  });
  afterAll(async () => {
    await sql.end();
  });

  it('does not let the web role insert a tenant, membership or role directly', async () => {
    await asRole('app_runtime', async () => {
      await expect(
        sql`insert into app.tenants (name, slug) values ('Direct', ${'direct-' + stamp})`,
      ).rejects.toMatchObject({ code: '42501' });
    });
  });

  it('keeps the decision and the table out of reach of every runtime role', async () => {
    for (const role of ['app_runtime', 'job_runtime', 'diagnostics_readonly']) {
      await asRole(role, async () => {
        await expect(
          sql`select platform.decide_organisation_signup(${randomUUID()}::uuid, 'APPROVED', 'someone', '')`,
        ).rejects.toMatchObject({ code: '42501' });
        await expect(sql`select * from platform.organisation_signups`).rejects.toMatchObject({
          code: '42501',
        });
      });
    }
  });

  it('creates a pending organisation: owner role assigned, membership held, audit event written', async () => {
    const a = await signUp(`user_a${stamp}`, `a-${stamp}@example.com`, 'Alpha Fuels');
    const [row] = await sql<{ status: string }[]>`
      select status from platform.organisation_signups where tenant_id = ${a.tenantId}`;
    expect(row?.status).toBe('PENDING');
    const [membership] = await sql<
      { status: string }[]
    >`select status from app.memberships where id = ${a.membershipId}`;
    expect(membership?.status).toBe('INVITED');
    const [role] = await sql<{ role_code: string; scope_type: string }[]>`
      select role_code, scope_type from app.membership_role_assignments where membership_id = ${a.membershipId}`;
    expect(role).toEqual({ role_code: 'OWNER', scope_type: 'TENANT' });
    const [audit] = await sql<{ n: number }[]>`
      select count(*)::int as n from platform.security_events
       where tenant_id = ${a.tenantId} and event_code = 'ACCESS.ORGANISATION_SIGNUP_REQUESTED'`;
    expect(audit?.n).toBe(1);
    const [tenant] = await sql<
      { slug: string }[]
    >`select slug from app.tenants where id = ${a.tenantId}`;
    expect(tenant?.slug).toMatch(/^alpha-fuels-[0-9a-f]{6}$/);
  });

  it('refuses a second sign-up for the same Clerk account or the same email', async () => {
    await signUp(`user_b${stamp}`, `b-${stamp}@example.com`, 'Bravo');
    await expect(
      signUp(`user_b${stamp}`, `other-${stamp}@example.com`, 'Bravo 2'),
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      signUp(`user_c${stamp}`, `B-${stamp}@EXAMPLE.com`, 'Bravo 3'),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('refuses an audit event that does not describe this exact signup', async () => {
    await expect(
      signUp(`user_d${stamp}`, `d-${stamp}@example.com`, 'Delta', { tenantId: randomUUID() }),
    ).rejects.toMatchObject({ code: '22023' });
    await expect(
      signUp(`user_e${stamp}`, `e-${stamp}@example.com`, 'Echo', {
        eventCode: 'ACCESS.SOMETHING_ELSE',
      }),
    ).rejects.toMatchObject({ code: '22023' });
    await expect(
      signUp(`user_f${stamp}`, `f-${stamp}@example.com`, 'Foxtrot', {
        details: { note: 'password' },
      }),
    ).rejects.toMatchObject({ code: '22023' });
  });

  it('rejects malformed Clerk ids, emails and names', async () => {
    await expect(signUp('not-a-clerk-id', `g-${stamp}@example.com`, 'Golf')).rejects.toMatchObject({
      code: '22023',
    });
    await expect(signUp(`user_g${stamp}`, 'not-an-email', 'Golf')).rejects.toMatchObject({
      code: '22023',
    });
    await expect(signUp(`user_h${stamp}`, `h-${stamp}@example.com`, 'x')).rejects.toMatchObject({
      code: '22023',
    });
  });

  it('gives a pending owner no access to anything, then only their own organisation once approved', async () => {
    const one = await signUp(`user_i${stamp}`, `i-${stamp}@example.com`, 'India One');
    const two = await signUp(`user_j${stamp}`, `j-${stamp}@example.com`, 'Juliet Two');

    // Pending: RLS requires an ACTIVE membership, so no organisation data or role is visible.
    // The person may see only their own (not yet active) membership row, which the sign-in
    // lookup needs; it carries no access.
    expect(await visibleTenants(one)).toEqual({
      tenants: [],
      memberships: [one.membershipId],
      grants: 0,
    });

    await asRole('migration_owner', async () => {
      await sql`select platform.decide_organisation_signup(${one.tenantId}::uuid, 'APPROVED', 'operator test', 'ok')`;
      await sql`select platform.decide_organisation_signup(${two.tenantId}::uuid, 'APPROVED', 'operator test', 'ok')`;
    });

    // Isolation in both directions: each owner sees their own organisation and never the other's.
    const seenOne = await visibleTenants(one);
    const seenTwo = await visibleTenants(two);
    expect(seenOne.tenants).toEqual([one.tenantId]);
    expect(seenTwo.tenants).toEqual([two.tenantId]);
    expect(seenOne.memberships).toEqual([one.membershipId]);
    expect(seenTwo.memberships).toEqual([two.membershipId]);

    // A context that names someone else's tenant with my own membership sees nothing.
    const forged = await visibleTenants({
      tenantId: two.tenantId,
      userId: one.userId,
      membershipId: one.membershipId,
    });
    expect(forged.tenants).toEqual([]);
    expect(forged.grants).toBe(0);
    expect(forged.memberships).not.toContain(two.membershipId);
  });

  it("keeps two approved organisations' real data apart: no reads, edits or planted rows across the line", async () => {
    const a = await signUp(`user_p${stamp}`, `p-${stamp}@example.com`, 'Papa Fuels');
    const b = await signUp(`user_q${stamp}`, `q-${stamp}@example.com`, 'Quebec Fuels');
    const data: Record<string, { entity: string; station: string }> = {};
    await asRole('migration_owner', async () => {
      for (const [key, ctx] of [
        ['a', a],
        ['b', b],
      ] as const) {
        await sql`select platform.decide_organisation_signup(${ctx.tenantId}::uuid, 'APPROVED', 'operator test', 'ok')`;
        // Approval itself made the workplace; read it back rather than planting a second one.
        const [made] = await sql<{ entity: string; station: string }[]>`
          select s.legal_entity_id as entity, s.id as station
            from app.stations s where s.tenant_id = ${ctx.tenantId}`;
        const entity = made!.entity;
        const station = made!.station;
        data[key] = { entity, station };
      }
    });

    async function inContext<T>(ctx: typeof a, work: () => Promise<T>): Promise<T> {
      await sql`select set_config('app.tenant_id', ${ctx.tenantId}, false),
                       set_config('app.actor_id', ${ctx.userId}, false),
                       set_config('app.membership_id', ${ctx.membershipId}, false),
                       set_config('app.active_membership_check_key', '', false)`;
      try {
        return await asRole('app_runtime', work);
      } finally {
        await sql`reset app.tenant_id`;
        await sql`reset app.actor_id`;
        await sql`reset app.membership_id`;
      }
    }

    const mine = await inContext(a, async () => ({
      stations: (await sql<{ id: string }[]>`select id from app.stations`).map((r) => r.id),
      entities: (await sql<{ id: string }[]>`select id from app.legal_entities`).map((r) => r.id),
    }));
    expect(mine.stations).toEqual([data.a!.station]);
    expect(mine.entities).toEqual([data.a!.entity]);

    await inContext(a, async () => {
      const edited =
        await sql`update app.stations set name = 'taken' where id = ${data.b!.station} returning id`;
      expect(edited.length).toBe(0);
      await expect(
        sql`insert into app.stations (tenant_id, legal_entity_id, code, name)
            values (${b.tenantId}, ${data.b!.entity}, ${'X' + stamp}, 'planted')`,
      ).rejects.toMatchObject({ code: '42501' });
    });

    const [untouched] = await sql<
      { name: string }[]
    >`select name from app.stations where id = ${data.b!.station}`;
    expect(untouched?.name).toBe('First Station');
  });

  it("never shows one organisation another's plan, and counts plan limits per organisation", async () => {
    const a = await signUp(`user_r${stamp}`, `r-${stamp}@example.com`, 'Romeo Fuels');
    const b = await signUp(`user_s${stamp}`, `s-${stamp}@example.com`, 'Sierra Fuels');
    await asRole('migration_owner', async () => {
      for (const ctx of [a, b]) {
        await sql`select platform.decide_organisation_signup(${ctx.tenantId}::uuid, 'APPROVED', 'operator test', 'ok')`;
      }
      // Give B a bigger plan and more stations; A must see none of it.
      await sql`select platform.set_organisation_plan(${b.tenantId}::uuid, 'GROWTH', 'isolation test', 'test')`;
      await sql`insert into app.stations (tenant_id, legal_entity_id, code, name)
                select ${b.tenantId}, legal_entity_id, ${'Z' + stamp}, 'Second' from app.stations
                 where tenant_id = ${b.tenantId} limit 1`;
    });
    await sql`select set_config('app.tenant_id', ${a.tenantId}, false),
                     set_config('app.actor_id', ${a.userId}, false),
                     set_config('app.membership_id', ${a.membershipId}, false),
                     set_config('app.active_membership_check_key', '', false)`;
    try {
      await asRole('app_runtime', async () => {
        const plans = await sql<
          { id: string; plan_key: string }[]
        >`select id, plan_key from app.tenants`;
        expect(plans).toEqual([{ id: a.tenantId, plan_key: 'STARTER' }]);
        const counted = await sql<{ n: number }[]>`select count(*)::int as n from app.stations`;
        expect(counted[0]?.n).toBe(1);
        const moved =
          await sql`update app.tenants set plan_key = 'UNLIMITED' where id = ${a.tenantId} returning id`.catch(
            (error: { code?: string }) => error.code,
          );
        expect(moved).toBe('42501');
      });
    } finally {
      await sql`reset app.tenant_id`;
      await sql`reset app.actor_id`;
      await sql`reset app.membership_id`;
    }
  });

  it('gives an approved owner a workplace to arrive at, and a pending or rejected one none', async () => {
    const pending = await signUp(
      `user_m${stamp}`,
      `m-${stamp}@example.com`,
      'Mike Co',
      {},
      'Mike Forecourt',
    );
    const approved = await signUp(
      `user_n${stamp}`,
      `n-${stamp}@example.com`,
      'November Co',
      {},
      'November Road',
    );
    const rejected = await signUp(`user_o${stamp}`, `o-${stamp}@example.com`, 'Oscar Co');
    const count = async (tenantId: string) => {
      const [row] = await sql<{ entities: number; stations: number }[]>`
        select (select count(*)::int from app.legal_entities where tenant_id = ${tenantId}) as entities,
               (select count(*)::int from app.stations where tenant_id = ${tenantId}) as stations`;
      return row!;
    };
    expect(await count(pending.tenantId)).toEqual({ entities: 0, stations: 0 });
    await asRole('migration_owner', async () => {
      await sql`select platform.decide_organisation_signup(${approved.tenantId}::uuid, 'APPROVED', 'operator test', 'ok')`;
      await sql`select platform.decide_organisation_signup(${rejected.tenantId}::uuid, 'REJECTED', 'operator test', 'no')`;
    });
    expect(await count(pending.tenantId)).toEqual({ entities: 0, stations: 0 });
    expect(await count(rejected.tenantId)).toEqual({ entities: 0, stations: 0 });
    expect(await count(approved.tenantId)).toEqual({ entities: 1, stations: 1 });
    const [station] = await sql<
      { name: string; status: string; timezone: string; entity: string }[]
    >`
      select s.name, s.status, s.timezone, e.legal_name as entity
        from app.stations s join app.legal_entities e on e.id = s.legal_entity_id
       where s.tenant_id = ${approved.tenantId}`;
    expect(station).toMatchObject({
      name: 'November Road',
      status: 'ONBOARDING',
      entity: 'November Co',
    });
    // The owner, once approved, can read exactly that station and nothing of anyone else's.
    await sql`select set_config('app.tenant_id', ${approved.tenantId}, false),
                     set_config('app.actor_id', ${approved.userId}, false),
                     set_config('app.membership_id', ${approved.membershipId}, false),
                     set_config('app.active_membership_check_key', '', false)`;
    try {
      const seen = await asRole(
        'app_runtime',
        () => sql<{ name: string }[]>`select name from app.stations`,
      );
      expect(seen.map((r) => r.name)).toEqual(['November Road']);
    } finally {
      await sql`reset app.tenant_id`;
      await sql`reset app.actor_id`;
      await sql`reset app.membership_id`;
    }
  });

  it('can decide a signup only once, and a rejection archives the organisation', async () => {
    const k = await signUp(`user_k${stamp}`, `k-${stamp}@example.com`, 'Kilo');
    await asRole('migration_owner', async () => {
      await sql`select platform.decide_organisation_signup(${k.tenantId}::uuid, 'REJECTED', 'operator test', 'no')`;
      await expect(
        sql`select platform.decide_organisation_signup(${k.tenantId}::uuid, 'APPROVED', 'operator test', '')`,
      ).rejects.toMatchObject({ code: 'P0001' });
    });
    const [tenant] = await sql<
      { status: string }[]
    >`select status from app.tenants where id = ${k.tenantId}`;
    expect(tenant?.status).toBe('ARCHIVED');
    expect((await visibleTenants(k)).tenants).toEqual([]);
  });

  it('tells the web role only the state of the account it asks about', async () => {
    await signUp(`user_l${stamp}`, `l-${stamp}@example.com`, 'Lima Co');
    const own = await asRole(
      'app_runtime',
      () => sql`select * from app.read_organisation_signup_state(${'user_l' + stamp})`,
    );
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ status: 'PENDING', organisation_name: 'Lima Co' });
    const none = await asRole(
      'app_runtime',
      () => sql`select * from app.read_organisation_signup_state('user_nobody')`,
    );
    expect(none).toHaveLength(0);
  });
});
