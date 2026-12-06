/**
 * Subscription tiers (DEC-064). The limits below are PROVISIONAL defaults: the owner has not yet
 * confirmed tier names, limits or prices. They live in this one file so changing them is a
 * one-line edit, and they are enforced on the server, never only in the UI.
 *
 * Prices are deliberately not here. Invoicing is by hand (DEC-064); billing comes later.
 * `UNLIMITED` is for organisations that existed before tiers (the original customer) and for
 * agreed enterprise deals. Only the platform operator can set it.
 */
export const PLAN_KEYS = ['STARTER', 'GROWTH', 'GROUP', 'UNLIMITED'] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

export type PlanDefinition = {
  key: PlanKey;
  label: string;
  /** Stations that are not archived. null = no limit. */
  maxStations: number | null;
  /** Active staff plus pending invitations. null = no limit. */
  maxStaff: number | null;
};

export const PLANS: Record<PlanKey, PlanDefinition> = {
  STARTER: { key: 'STARTER', label: 'Starter', maxStations: 1, maxStaff: 10 },
  GROWTH: { key: 'GROWTH', label: 'Growth', maxStations: 5, maxStaff: 50 },
  GROUP: { key: 'GROUP', label: 'Group', maxStations: 25, maxStaff: 250 },
  UNLIMITED: { key: 'UNLIMITED', label: 'Unlimited', maxStations: null, maxStaff: null },
};

export function isPlanKey(value: unknown): value is PlanKey {
  return typeof value === 'string' && (PLAN_KEYS as readonly string[]).includes(value);
}

export type LimitedResource = 'stations' | 'staff';

export function limitFor(plan: PlanKey, resource: LimitedResource): number | null {
  return resource === 'stations' ? PLANS[plan].maxStations : PLANS[plan].maxStaff;
}

/** True when adding one more would go over the plan's limit. */
export function wouldExceed(plan: PlanKey, resource: LimitedResource, current: number): boolean {
  const limit = limitFor(plan, resource);
  return limit !== null && current + 1 > limit;
}

export function limitMessage(plan: PlanKey, resource: LimitedResource): string {
  const limit = limitFor(plan, resource);
  const noun = resource === 'stations' ? (limit === 1 ? 'station' : 'stations') : 'staff members';
  return `Your ${PLANS[plan].label} plan includes up to ${limit} ${noun}. Open Settings, then Plan, to move to a bigger plan.`;
}

/** Tiers an owner may pick for themselves, smallest first. UNLIMITED is arranged with us. */
export const SELF_SERVICE_PLAN_KEYS = ['STARTER', 'GROWTH', 'GROUP'] as const;

export function isSelfServicePlanKey(
  value: unknown,
): value is (typeof SELF_SERVICE_PLAN_KEYS)[number] {
  return typeof value === 'string' && (SELF_SERVICE_PLAN_KEYS as readonly string[]).includes(value);
}

export type PlanUsage = { stations: number; staff: number };

/** Plain-language reasons the usage does not fit the plan; empty when it fits. */
export function planFitProblems(plan: PlanKey, usage: PlanUsage): string[] {
  const problems: string[] = [];
  const { maxStations, maxStaff } = PLANS[plan];
  if (maxStations !== null && usage.stations > maxStations) {
    problems.push(
      `You have ${usage.stations} ${usage.stations === 1 ? 'station' : 'stations'} and ${PLANS[plan].label} allows ${maxStations}.`,
    );
  }
  if (maxStaff !== null && usage.staff > maxStaff) {
    problems.push(
      `You have ${usage.staff} ${usage.staff === 1 ? 'staff member or invitation' : 'staff members and invitations'} and ${PLANS[plan].label} allows ${maxStaff}.`,
    );
  }
  return problems;
}
