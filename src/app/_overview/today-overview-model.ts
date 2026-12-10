import type { StatusTone } from '@/design-system/primitives';
import type {
  OperationsApprovalStatus,
  OperationsCloseStatus,
} from '@/modules/forecourt/operations-status';
import type { CurrentContext } from '@/modules/context/contracts';

export type DashboardScope = { tenantId: string; legalEntityId?: string; stationId?: string };

/**
 * Carry the chosen organisation and station on a link. The link may already have a query
 * (`/profitability?view=position`), so the scope is merged into it rather than appended.
 * No station chosen means "all stations".
 */
export function withScope(href: string, scope: Partial<DashboardScope>): string {
  const [path = '', existing = ''] = href.split('?');
  const params = new URLSearchParams(existing);
  if (scope.tenantId) params.set('tenantId', scope.tenantId);
  if (scope.legalEntityId) params.set('legalEntityId', scope.legalEntityId);
  if (scope.stationId) params.set('stationId', scope.stationId);
  else params.set('allStations', 'true');
  return `${path}?${params}`;
}

/** Convert only the server-verified current scope into dashboard input. */
export function dashboardScopeFromCurrentContext(
  current: CurrentContext | null,
): DashboardScope | undefined {
  if (!current) return undefined;
  return {
    tenantId: current.organisationId,
    ...(current.legalEntityId ? { legalEntityId: current.legalEntityId } : {}),
    ...(current.stationId ? { stationId: current.stationId } : {}),
  };
}

/**
 * Presentation of the server-projected Daily Operations status. The server
 * owns the status values; this only maps them to plain wording and a tone.
 */
export const CLOSE_STATUS_PRESENTATION: Readonly<
  Record<OperationsCloseStatus, { label: string; tone: StatusTone }>
> = {
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  OPEN: { label: 'Open', tone: 'informational' },
  IN_PROGRESS: { label: 'In progress', tone: 'informational' },
  READY_FOR_REVIEW: { label: 'Ready for review', tone: 'pending' },
  READY_TO_CLOSE: { label: 'Ready to close', tone: 'pending' },
  CLOSED: { label: 'Closed', tone: 'positive' },
  BLOCKED: { label: 'Blocked', tone: 'critical' },
  EXCEPTION: { label: 'Closed with exception', tone: 'warning' },
};

const APPROVAL_LABELS: Readonly<Record<OperationsApprovalStatus, string>> = {
  NO_REVISION: '',
  DRAFT: 'Draft',
  READY: 'Ready to submit',
  SUBMITTED: 'Submitted',
  PENDING_APPROVAL: 'Awaiting approval',
  RETURNED: 'Returned for changes',
  REJECTED: 'Rejected',
  APPROVED: 'Approved',
  POSTED: 'Posted',
  LOCKED: 'Locked',
};

/** Empty when there is no revision to describe. */
export function approvalLabel(status: OperationsApprovalStatus): string {
  return APPROVAL_LABELS[status] ?? '';
}

export type TodayOperations = {
  station: { name: string };
  currentBusinessDate: string;
  /** The day the shifts below belong to; older than today when a day was never closed. */
  selectedBusinessDay?: { date: string } | null;
  status: { close: OperationsCloseStatus; approval: OperationsApprovalStatus };
  shifts: ReadonlyArray<{ id: string; state: string }>;
};

export type AttentionRow = { id: string; title: string; detail: string; href: string };

/**
 * Only states the server already marks as needing a person are surfaced.
 * Nothing is inferred, and no approval record is created or implied.
 */
export function operationsAttention(
  operations: TodayOperations,
  href: string,
): AttentionRow | null {
  const { close, approval } = operations.status;
  const station = operations.station.name;
  if (close === 'BLOCKED') {
    return {
      id: 'operations-blocked',
      title: `${station} is blocked`,
      detail:
        approvalLabel(approval) || 'Daily operations cannot be completed until this is resolved.',
      href,
    };
  }
  if (close === 'EXCEPTION') {
    return {
      id: 'operations-exception',
      title: `${station} closed with an exception`,
      detail: 'Review the day before it is locked.',
      href,
    };
  }
  if (close === 'READY_TO_CLOSE') {
    return {
      id: 'operations-ready-to-close',
      title: `${station} is ready to close`,
      detail: approvalLabel(approval) || 'The day is approved and can be closed.',
      href,
    };
  }
  if (close === 'READY_FOR_REVIEW') {
    return {
      id: 'operations-review',
      title: `${station} is ready for review`,
      detail: approvalLabel(approval) || 'The day is waiting for a reviewer.',
      href,
    };
  }
  return null;
}

export function countSuspendedCustomers(customers: ReadonlyArray<{ status: string }>): number {
  return customers.filter((customer) => customer.status === 'SUSPENDED').length;
}

export function countActiveCustomers(customers: ReadonlyArray<{ status: string }>): number {
  return customers.filter((customer) => customer.status === 'ACTIVE').length;
}

export function countOpenShifts(shifts: ReadonlyArray<{ state: string }>): number {
  return shifts.filter((shift) => shift.state === 'OPEN').length;
}

export function shiftSummary(shifts: ReadonlyArray<{ state: string }>): string {
  if (shifts.length === 0) return 'No shifts yet';
  const open = shifts.filter((shift) => shift.state === 'OPEN').length;
  const noun = shifts.length === 1 ? 'shift' : 'shifts';
  return open > 0 ? `${shifts.length} ${noun} · ${open} open` : `${shifts.length} ${noun}`;
}

/** "(yesterday)" or "(3 days ago)" when the open business date is not today; empty when it is. */
export function dayAgeNote(date: string, today: string): string {
  const days = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000,
  );
  if (!Number.isFinite(days) || days <= 0) return '';
  return days === 1 ? '(yesterday)' : `(${days} days ago)`;
}
