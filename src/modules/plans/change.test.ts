import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const state = vi.hoisted(() => ({
  roles: [{ roleCode: 'OWNER', scopeType: 'TENANT' }] as { roleCode: string; scopeType: string }[],
  overview: { plan: 'STARTER', usage: { stations: 1, staff: 1 } } as unknown,
  rpc: { changed: true, from: 'STARTER', to: 'GROWTH' } as unknown,
  rpcError: undefined as unknown,
  executed: 0,
  events: [] as unknown[],
}));

vi.mock('../../platform/config/env', () => ({
  getAuditSigningKey: () => ({ keyId: 'k', secret: 's'.repeat(32) }),
}));
vi.mock('../../platform/security/permissions', () => ({ authorize: vi.fn() }));
vi.mock('../tenancy/authority', () => ({
  resolveTenantExecutionContext: async () => ({
    authorization: { roleAssignments: state.roles },
    membership: { membershipId: 'm1' },
    actor: { identityId: 'u1' },
    transaction: { requestId: 'r1' },
  }),
}));
vi.mock('../audit/contracts', () => ({
  appendSecurityEvent: async (event: unknown) => {
    state.events.push(event);
  },
}));
vi.mock('./overview', () => ({ readPlanOverview: async () => state.overview }));
vi.mock('../../platform/db/transaction', () => ({
  withTenantTransaction: async (_ctx: unknown, work: (tx: unknown) => unknown) =>
    work({
      execute: async () => {
        state.executed += 1;
        if (state.rpcError) throw state.rpcError;
        return [{ result: state.rpc, name: 'Acme Fuels' }];
      },
    }),
}));

import { authorize } from '../../platform/security/permissions';
import { changeOwnPlan } from './change';

const tenantId = '11111111-1111-4111-8111-111111111111';
const request = new Request('http://localhost/api/plan', { method: 'POST' });

beforeEach(() => {
  state.roles = [{ roleCode: 'OWNER', scopeType: 'TENANT' }];
  state.overview = { plan: 'STARTER', usage: { stations: 1, staff: 1 } };
  state.rpc = { changed: true, from: 'STARTER', to: 'GROWTH' };
  state.rpcError = undefined;
  state.executed = 0;
  state.events = [];
  vi.mocked(authorize).mockReset();
});

describe('changeOwnPlan (DEC-065)', () => {
  it('upgrades, records a signed event and tells the operator', async () => {
    const notify = vi.fn(async () => {});
    const result = await changeOwnPlan(request, { tenantId, plan: 'GROWTH' }, { notify });
    expect(result).toEqual({ changed: true, from: 'STARTER', to: 'GROWTH' });
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({ permissionCode: 'tenant.manage' }),
    );
    expect(state.events).toHaveLength(1);
    expect(notify).toHaveBeenCalledWith({
      organisationName: 'Acme Fuels',
      from: 'STARTER',
      to: 'GROWTH',
    });
  });

  it('keeps the change when the operator email fails', async () => {
    const notify = vi.fn(async () => {
      throw new Error('mail down');
    });
    await expect(
      changeOwnPlan(request, { tenantId, plan: 'GROWTH' }, { notify }),
    ).resolves.toMatchObject({
      changed: true,
    });
  });

  it('refuses anyone who is not the tenant owner, before touching the database', async () => {
    state.roles = [{ roleCode: 'ADMINISTRATOR', scopeType: 'TENANT' }];
    await expect(changeOwnPlan(request, { tenantId, plan: 'GROWTH' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(state.executed).toBe(0);
  });

  it('refuses a station-scoped owner role', async () => {
    state.roles = [{ roleCode: 'OWNER', scopeType: 'STATION' }];
    await expect(changeOwnPlan(request, { tenantId, plan: 'GROWTH' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('refuses to choose UNLIMITED or an unknown plan', async () => {
    await expect(changeOwnPlan(request, { tenantId, plan: 'UNLIMITED' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(changeOwnPlan(request, { tenantId, plan: 'FREE' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(changeOwnPlan(request, { plan: 'GROWTH' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('leaves an arranged UNLIMITED organisation to the operator', async () => {
    state.overview = { plan: 'UNLIMITED', usage: { stations: 1, staff: 1 } };
    await expect(changeOwnPlan(request, { tenantId, plan: 'GROWTH' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(state.executed).toBe(0);
  });

  it('does nothing and does not notify when already on that plan', async () => {
    const notify = vi.fn();
    const result = await changeOwnPlan(request, { tenantId, plan: 'STARTER' }, { notify });
    expect(result.changed).toBe(false);
    expect(state.executed).toBe(0);
    expect(state.events).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('blocks a downgrade while usage is over the smaller limit', async () => {
    state.overview = { plan: 'GROWTH', usage: { stations: 3, staff: 5 } };
    await expect(changeOwnPlan(request, { tenantId, plan: 'STARTER' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(state.executed).toBe(0);
  });

  it('turns a database usage-changed refusal into a plain retry message', async () => {
    state.rpcError = Object.assign(new Error('x'), { code: 'P0001' });
    await expect(changeOwnPlan(request, { tenantId, plan: 'GROWTH' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(state.events).toHaveLength(0);
  });
});
