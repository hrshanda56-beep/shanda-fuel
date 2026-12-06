import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { decideOrganisationSignup } from '../../src/modules/signup/operator-decision';
import type { EmailMessage, EmailSender } from '../../src/platform/email';

// DEC-060: the operator decides a sign-up and the owner is emailed. Runs as the migration owner,
// exactly like the real operator command, with a fake email sender (nothing is delivered).
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the operator decision tests.');

let sql: ReturnType<typeof postgres>;
const stamp = randomUUID().replaceAll('-', '').slice(0, 10);

function fakeSender(fail = false) {
  const sent: EmailMessage[] = [];
  const sender: EmailSender = {
    async send(message) {
      if (fail) throw new Error('provider down');
      sent.push(message);
      return { messageId: 'fake' };
    },
  };
  return { sent, sender };
}

async function signUp(label: string) {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const membershipId = randomUUID();
  const email = `${label}-${stamp}@example.test`;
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
    await sql`select app.create_self_service_organisation(
      ${tenantId}::uuid, ${userId}::uuid, ${membershipId}::uuid,
      ${'user_' + label + stamp}, ${email}, 'Owner <Person>', ${'Co ' + label + stamp}, 'Main Station',
      ${payload}::text::jsonb)`;
  } finally {
    await sql.unsafe('reset role');
  }
  return { tenantId, email, company: `Co ${label}${stamp}` };
}

async function statusOf(tenantId: string) {
  const [row] = await sql<{ status: string; decision_note: string | null }[]>`
    select status, decision_note from platform.organisation_signups where tenant_id = ${tenantId}::uuid`;
  return row!;
}

const base = { appUrl: 'https://fuel.example.test/', decidedBy: 'operator test' };

describe('operator sign-up decision', () => {
  beforeAll(() => {
    sql = postgres(databaseUrl, { max: 1 });
  });
  afterAll(async () => {
    await sql.end();
  });

  it('approves and emails the owner a sign-in link, with no secret in it', async () => {
    const s = await signUp('approve');
    const { sent, sender } = fakeSender();
    const result = await decideOrganisationSignup({
      ...base,
      sql,
      emailSender: () => sender,
      tenantId: s.tenantId,
      decision: 'APPROVED',
      note: 'checked',
    });
    expect(result).toEqual({ company: s.company, emailSent: true });
    expect((await statusOf(s.tenantId)).status).toBe('APPROVED');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(s.email);
    expect(sent[0]!.html).toContain('href="https://fuel.example.test/login"');
    expect(sent[0]!.html).toContain('Owner &lt;Person&gt;');
  });

  it('refuses a rejection with no reason and writes nothing', async () => {
    const s = await signUp('noreason');
    const { sent, sender } = fakeSender();
    await expect(
      decideOrganisationSignup({
        ...base,
        sql,
        emailSender: () => sender,
        tenantId: s.tenantId,
        decision: 'REJECTED',
        note: '  ',
      }),
    ).rejects.toThrow(/needs a reason/);
    expect((await statusOf(s.tenantId)).status).toBe('PENDING');
    expect(sent).toHaveLength(0);
  });

  it('rejects with the operator reason, stores it and emails it to the owner', async () => {
    const s = await signUp('reject');
    const { sent, sender } = fakeSender();
    const reason = 'We could not verify the company <registration>';
    const result = await decideOrganisationSignup({
      ...base,
      sql,
      emailSender: () => sender,
      tenantId: s.tenantId,
      decision: 'REJECTED',
      note: reason,
    });
    expect(result.emailSent).toBe(true);
    const row = await statusOf(s.tenantId);
    expect(row.status).toBe('REJECTED');
    expect(row.decision_note).toBe(reason);
    expect(sent[0]!.to).toBe(s.email);
    expect(sent[0]!.text).toContain(`Reason: ${reason}`);
    expect(sent[0]!.html).toContain('We could not verify the company &lt;registration&gt;');
    expect(sent[0]!.html).not.toContain('/login');
  });

  it('keeps the decision when the email fails, and says so', async () => {
    const s = await signUp('mailfail');
    const { sender } = fakeSender(true);
    const result = await decideOrganisationSignup({
      ...base,
      sql,
      emailSender: () => sender,
      tenantId: s.tenantId,
      decision: 'APPROVED',
    });
    expect(result.emailSent).toBe(false);
    expect((await statusOf(s.tenantId)).status).toBe('APPROVED');
  });

  it('keeps the decision when email is not configured at all', async () => {
    const s = await signUp('noconfig');
    const result = await decideOrganisationSignup({
      ...base,
      sql,
      emailSender: () => {
        throw new Error('not configured');
      },
      tenantId: s.tenantId,
      decision: 'APPROVED',
    });
    expect(result.emailSent).toBe(false);
    expect((await statusOf(s.tenantId)).status).toBe('APPROVED');
  });

  it('decides a sign-up only once and emails nobody the second time', async () => {
    const s = await signUp('twice');
    const first = fakeSender();
    await decideOrganisationSignup({
      ...base,
      sql,
      emailSender: () => first.sender,
      tenantId: s.tenantId,
      decision: 'APPROVED',
    });
    const second = fakeSender();
    await expect(
      decideOrganisationSignup({
        ...base,
        sql,
        emailSender: () => second.sender,
        tenantId: s.tenantId,
        decision: 'REJECTED',
        note: 'changed my mind',
      }),
    ).rejects.toThrow(/already decided/);
    expect(second.sent).toHaveLength(0);
    expect((await statusOf(s.tenantId)).status).toBe('APPROVED');
  });

  it('refuses a bad tenant id or an unknown signup', async () => {
    const { sender } = fakeSender();
    await expect(
      decideOrganisationSignup({
        ...base,
        sql,
        emailSender: () => sender,
        tenantId: 'nope',
        decision: 'APPROVED',
      }),
    ).rejects.toThrow(/valid tenant id/);
    await expect(
      decideOrganisationSignup({
        ...base,
        sql,
        emailSender: () => sender,
        tenantId: randomUUID(),
        decision: 'APPROVED',
      }),
    ).rejects.toThrow(/No signup found/);
  });
});
