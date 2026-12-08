'use client';

import { useCallback, useEffect, useState } from 'react';

import { Button } from '../../../design-system/primitives';
import { dailyOperationsProblem } from './daily-operations-state';
import { dailyDayHref, overviewApiHref } from './daily-href';
import { dayShiftRows, type StepOverview } from './next-step';

type Props = Readonly<{
  tenantId: string;
  stationId: string;
  businessDayId: string;
  /** The shift whose screen this is shown on. */
  currentShiftId: string;
  /** True while there are figures not saved yet: starting another shift waits until they are. */
  unsaved: boolean;
}>;

/**
 * "Shifts on this day" inside a shift's own screen, so the other shift of the day is one click away
 * from where the numbers are entered. An opened shift links to its screen; a shift not yet opened
 * has a button that opens it (the server still refuses one that is too early or overlaps another,
 * and says why). It stays out of the way when it cannot load or the day has only one shift.
 */
export function DayShiftsStrip({
  tenantId,
  stationId,
  businessDayId,
  currentShiftId,
  unsaved,
}: Props) {
  const [overview, setOverview] = useState<StepOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      const response = await fetch(overviewApiHref({ tenantId, stationId, businessDayId }), {
        cache: 'no-store',
      });
      setOverview(response.ok ? ((await response.json()) as StepOverview) : null);
    } catch {
      setOverview(null);
    }
  }, [tenantId, stationId, businessDayId]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  if (!overview) return null;
  const rows = dayShiftRows(overview, { tenantId, stationId }, () => crypto.randomUUID());
  if (rows.length < 2) return null;

  async function open(action: NonNullable<(typeof rows)[number]['action']>) {
    setBusy(true);
    setError(undefined);
    try {
      const response = await fetch('/api/forecourt/commands', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `day-shifts-${action.commandType}-${action.subjectId}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ commandType: action.commandType, ...action.values }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          message?: string;
          code?: string;
          details?: Record<string, unknown>;
        };
        throw new Error(
          dailyOperationsProblem(response.status, body.code, body.message, {
            details: body.details,
            stationId,
            tenantId,
          }).message,
        );
      }
      // The new shift needs its opening readings, which its own screen asks for first.
      window.location.assign(
        dailyDayHref({
          tenantId,
          stationId,
          businessDayId: String(action.values.businessDayId),
          shiftId: String(action.values.shiftId),
        }),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not go through.');
      await load();
      setBusy(false);
    }
  }

  return (
    <section className="day-shifts-strip" aria-label="Shifts on this day">
      <h3>Shifts on this day</h3>
      <ul>
        {rows.map((row) => {
          const here = row.key === currentShiftId;
          return (
            <li key={row.key}>
              <span>
                <strong>{row.heading}</strong> <small>{here ? 'this shift' : row.status}</small>
              </span>
              {row.link && !here ? (
                <a className="button button-secondary" href={row.link.href}>
                  {row.link.label}
                </a>
              ) : null}
              {row.action ? (
                <Button
                  variant="secondary"
                  disabled={busy || unsaved || row.blocked}
                  onClick={() => void open(row.action!)}
                >
                  {row.startLabel}
                </Button>
              ) : null}
              {row.action && unsaved ? (
                <small className="panel-detail">Save your changes first, then open it.</small>
              ) : row.note ? (
                <small className="panel-detail">{row.note}</small>
              ) : null}
            </li>
          );
        })}
      </ul>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
