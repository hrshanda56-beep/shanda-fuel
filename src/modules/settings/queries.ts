import 'server-only';

import { z } from 'zod';

import {
  findLegalEntity,
  findOrganisation,
  findStation,
  type AvailableContext,
  type ContextResolution,
} from '../context';
import { resolveCurrentContext } from '../context/server';
import { readAuthenticatedAccount } from '../identity/account';
import { AppError } from '../../platform/errors';
import { authorize } from '../../platform/security';
import { isPermissionGranted } from '../../platform/security/permissions';
import { resolveTenantExecutionContext, type TenantExecutionContext } from '../tenancy/server';
import { withTenantTransaction } from '../../platform/db/transaction';
import { readPlanOverview, type PlanOverview } from '../plans/overview';
import { listStationStaff, resolveStaffOverview } from '../staff';

import { resolveSetupAccess } from '../setup/readiness-queries';

import type { SettingsAccount, SettingsStationView, SettingsView } from './contracts';

const sessionSchema = z.object({
  user: z.object({
    id: z.string().uuid(),
    name: z.string().trim().min(1),
    email: z.string().email().nullable(),
  }),
  session: z.object({
    userId: z.string().uuid(),
  }),
});

export type SettingsSessionReader = Readonly<{
  api: Readonly<{
    getSession: (input: {
      headers: Headers;
      query?: { disableCookieCache?: boolean };
    }) => Promise<unknown>;
  }>;
}>;

export type SettingsDependencies = Readonly<{
  readSession?: (request: Request) => Promise<unknown>;
  resolveContext?: (request: Request) => Promise<ContextResolution>;
  resolveAuthority?: (input: {
    request: Request;
    requestedTenantId: string;
    now?: Date;
  }) => Promise<TenantExecutionContext>;
  listStationStaff?: typeof listStationStaff;
  readPlan?: (authority: TenantExecutionContext, tenantId: string) => Promise<PlanOverview | null>;
  now?: Date;
}>;

function readPlanForOwner(authority: TenantExecutionContext, tenantId: string) {
  return withTenantTransaction(authority.transaction, (transaction) =>
    readPlanOverview(transaction, tenantId),
  );
}

async function readAccount(
  request: Request,
  readSession: (request: Request) => Promise<unknown>,
): Promise<SettingsAccount> {
  const result = await readSession(request);
  const parsed = sessionSchema.safeParse(result);
  if (!parsed.success || parsed.data.user.id !== parsed.data.session.userId) {
    throw new AppError('UNAUTHENTICATED', 'Authentication is required');
  }

  return {
    name: parsed.data.user.name,
    email: parsed.data.user.email,
  };
}

function buildStation(
  available: AvailableContext,
  organisationId: string,
  legalEntityId: string | undefined,
  stationId: string | undefined,
) {
  if (!stationId) return null;

  const organisation = findOrganisation(available, organisationId);
  if (!organisation) throw new AppError('FORBIDDEN', 'The selected organisation is not authorised');

  const stationMatch = findStation(organisation, stationId);
  if (!stationMatch) throw new AppError('FORBIDDEN', 'The selected station is not authorised');
  if (legalEntityId && stationMatch.legalEntity.id !== legalEntityId) {
    throw new AppError('FORBIDDEN', 'The selected station is not authorised for this legal entity');
  }

  return {
    id: stationMatch.station.id,
    code: stationMatch.station.code,
    name: stationMatch.station.name,
    timezone: stationMatch.station.timezone,
    ...(stationMatch.station.status ? { status: stationMatch.station.status } : {}),
  };
}

/**
 * Convert the canonical authorised Context tree into the narrow Settings DTO.
 * This function deliberately accepts no client-selected IDs; the selection has
 * already been revalidated by the Context contract.
 */
export function buildSettingsView(
  account: SettingsAccount,
  resolution: ContextResolution,
  staff?: SettingsView['staff'],
): SettingsView {
  const current = resolution.current;
  if (!current) {
    return {
      account,
      context: {
        status: 'unavailable',
        legalEntities: [],
        selectedStation: null,
      },
      ...(staff ? { staff } : {}),
    };
  }

  const organisation = findOrganisation(resolution.available, current.organisationId);
  if (!organisation) {
    throw new AppError('FORBIDDEN', 'The selected organisation is not authorised');
  }

  if (current.legalEntityId && !findLegalEntity(organisation, current.legalEntityId)) {
    throw new AppError('FORBIDDEN', 'The selected legal entity is not authorised');
  }

  return {
    account,
    context: {
      status: 'ready',
      organisation: { id: organisation.id, name: organisation.name },
      legalEntities: organisation.legalEntities.map((legalEntity) => ({
        id: legalEntity.id,
        name: legalEntity.name,
      })),
      // Every station this person may see, in every company: the Stations section is the place
      // to find a station, so a new one must show here whichever company or station is selected.
      stations: organisation.legalEntities.flatMap((entity) =>
        entity.stations.map((station) => ({
          id: station.id,
          name: station.name,
          code: station.code,
          timezone: station.timezone,
          ...(station.status ? { status: station.status } : {}),
        })),
      ),
      selectedStation: buildStation(
        resolution.available,
        organisation.id,
        current.legalEntityId,
        current.stationId,
      ),
    },
    ...(staff ? { staff } : {}),
  };
}

/** The read-only station view for someone who may see one station's staff or activity. */
async function resolveStationView(
  authority: TenantExecutionContext,
  resolution: ContextResolution,
  now: Date | undefined,
  readStaff: typeof listStationStaff,
): Promise<SettingsStationView | null> {
  const current = resolution.current;
  if (!current?.stationId) return null;
  const organisation = findOrganisation(resolution.available, current.organisationId);
  const match = organisation ? findStation(organisation, current.stationId) : undefined;
  if (!organisation || !match) return null;
  const scope = {
    tenantId: organisation.id,
    scopeType: 'STATION' as const,
    legalEntityId: match.legalEntity.id,
    stationId: match.station.id,
  };
  const may = (permissionCode: 'membership.view.station' | 'audit.view.station') =>
    isPermissionGranted({
      actor: authority.authorization,
      permissionCode,
      requestedScope: scope,
      now,
    });
  const canViewStaff = may('membership.view.station');
  const canViewActivity = may('audit.view.station');
  if (!canViewStaff && !canViewActivity) return null;
  return {
    stationId: match.station.id,
    stationName: match.station.name,
    canViewStaff,
    canViewActivity,
    staff: canViewStaff ? await readStaff(authority, match.station.id) : [],
  };
}

/** Resolve real account and authorised organisation hierarchy for Settings. */
export async function resolveSettings(
  request: Request,
  dependencies: SettingsDependencies = {},
): Promise<SettingsView> {
  const readSession = dependencies.readSession ?? readAuthenticatedAccount;
  const account = await readAccount(request, readSession);
  const resolution = await (dependencies.resolveContext ?? resolveCurrentContext)(request);

  if (resolution.current) {
    const authority = await (dependencies.resolveAuthority ?? resolveTenantExecutionContext)({
      request,
      requestedTenantId: resolution.current.organisationId,
      now: dependencies.now,
    });
    const tenantScope = {
      tenantId: resolution.current.organisationId,
      scopeType: 'TENANT' as const,
    };
    const organisationReader = isPermissionGranted({
      actor: authority.authorization,
      permissionCode: 'tenant.view',
      requestedScope: tenantScope,
      now: dependencies.now,
    });
    if (!organisationReader) {
      const stationView = await resolveStationView(
        authority,
        resolution,
        dependencies.now,
        dependencies.listStationStaff ?? listStationStaff,
      );
      if (stationView) return { ...buildSettingsView(account, resolution), stationView };
      authorize({
        actor: authority.authorization,
        permissionCode: 'tenant.view',
        requestedScope: tenantScope,
        now: dependencies.now,
      });
    }
    const staff = await resolveStaffOverview(authority, { now: dependencies.now });
    const isOwner = authority.authorization.roleAssignments.some(
      (assignment) => assignment.roleCode === 'OWNER' && assignment.scopeType === 'TENANT',
    );
    const plan = isOwner
      ? await (dependencies.readPlan ?? readPlanForOwner)(
          authority,
          resolution.current.organisationId,
        )
      : null;
    return {
      ...buildSettingsView(account, resolution, staff),
      ...(plan ? { plan: { current: plan.plan, usage: plan.usage } } : {}),
      access: resolveSetupAccess(authority, dependencies.now),
    };
  }

  return buildSettingsView(account, resolution);
}
