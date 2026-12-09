/**
 * The addresses that carry "which day, which shift" between the Daily Operations screens. A past
 * day must keep its own day and shift on every hop; leaving either out lands on today's day.
 */
type Where = Readonly<{
  tenantId: string;
  stationId: string;
  businessDayId?: string | undefined;
  shiftId?: string | undefined;
}>;

function query(where: Where): string {
  const params = new URLSearchParams({ tenantId: where.tenantId, stationId: where.stationId });
  if (where.businessDayId) params.set('businessDayId', where.businessDayId);
  if (where.shiftId) params.set('shiftId', where.shiftId);
  return params.toString();
}

/** The Daily Operations page for one day (and shift), or for today's day when none is given. */
export const dailyDayHref = (where: Where): string => `/operations/daily?${query(where)}`;

/** Keep a Daily Operations address in context while opening a particular review step. */
export function dailyStepHref(href: string, step: number): string {
  const [path = '', existing = ''] = href.split('?');
  const params = new URLSearchParams(existing);
  params.set('step', String(step));
  return `${path}?${params.toString()}`;
}

/** The overview the next-step card reads, for the day being worked on. */
export const overviewApiHref = (where: Pick<Where, 'tenantId' | 'stationId' | 'businessDayId'>) =>
  `/api/forecourt/operations/overview?${query(where)}`;
