'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { Button, Card } from '../../../design-system/primitives';
import { dailyDayHref, overviewApiHref } from './daily-href';
import { dailyOperationsProblem } from './daily-operations-state';
import { dayShiftRows, nextStep, type DayShiftRow, type StepOverview } from './next-step';

type Props = Readonly<{
  tenantId: string;
  stationId: string;
  businessDayId: string;
  shiftId: string;
  /** "Night shift, 08 Dec 2026", said back to the person. */
  what: string;
  /** Goes back to the read-only view of what was submitted. */
  onReview: () => void;
}>;

type Choice = Readonly<{ key: string; label: string; run: () => void }>;

/**
 * What to do once figures are submitted: a tick, one line, and the few things that make sense
 * next. Only options this person can use are shown, and the main one changes with the situation
 * (another shift to record, an earlier day still without figures, a shift to close, or nothing).
 */
export function SubmittedNextSteps({
  tenantId,
  stationId,
  businessDayId,
  shiftId,
  what,
  onReview,
}: Props) {
  const router = useRouter();
  const [overview, setOverview] = useState<StepOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(overviewApiHref({ tenantId, stationId, businessDayId }), {
          cache: 'no-store',
        });
        if (!cancelled && response.ok) setOverview((await response.json()) as StepOverview);
      } catch {
        /* The screen still offers Back to Today and Review. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tenantId, stationId, businessDayId]);

  async function startShift(action: NonNullable<DayShiftRow['action']>) {
    setBusy(true);
    setProblem(undefined);
    try {
      const response = await fetch('/api/forecourt/commands', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `submitted-next-${action.commandType}-${action.subjectId}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ commandType: action.commandType, ...action.values }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          message?: string;
          code?: string;
          details?: Record<string, unknown>;
        };
        setProblem(
          dailyOperationsProblem(response.status, body.code, body.message, {
            details: body.details,
            stationId,
            tenantId,
          }).message,
        );
        setBusy(false);
        return;
      }
      router.push(
        dailyDayHref({
          tenantId,
          stationId,
          businessDayId: String(action.values.businessDayId),
          shiftId: String(action.values.shiftId),
        }),
      );
    } catch {
      setProblem('That did not go through. Check the connection, then try again.');
      setBusy(false);
    }
  }

  const main: Choice[] = [];
  if (overview) {
    const where = { tenantId, stationId };
    const rows = dayShiftRows(overview, where, () => crypto.randomUUID());
    // Another shift of this day that still needs its figures.
    for (const row of rows) {
      if (row.key === shiftId) continue;
      const name = row.heading.split(' · ')[0] ?? row.heading;
      if (row.action) {
        const action = row.action;
        main.push({
          key: row.key,
          label: `${name.replace(/ shift$/i, '')} shift`,
          run: () => void startShift(action),
        });
      } else if (row.link && row.tone !== 'positive' && row.status !== 'Report sent') {
        const href = row.link.href;
        main.push({
          key: row.key,
          label: `Continue ${name.replace(/ shift$/i, '').toLowerCase()}`,
          run: () => router.push(href),
        });
      }
    }
    // An earlier day is still being caught up on: go back to the list for the next one.
    const day = overview.selectedBusinessDay;
    if (day && day.date < overview.currentBusinessDate) {
      main.push({
        key: 'next-day',
        label: 'Next past day',
        run: () =>
          router.push(
            `/operations/daily/past-days?${new URLSearchParams({ tenantId, stationId })}`,
          ),
      });
    }
    // Closing the shift is the next step on the day for whoever may do it.
    const step = nextStep(overview, where, () => crypto.randomUUID());
    if (step.action && step.action.kind === 'command' && step.stage === 2) {
      main.push({
        key: 'close',
        label: step.action.label,
        run: () => router.push('/'),
      });
    }
  }
  const [primary, ...others] = main;

  return (
    <Card as="section" className="submitted-next" aria-labelledby="submitted-next-title">
      <div className="submitted-next-head" role="status">
        <span className="submitted-next-tick" aria-hidden="true">
          ✓
        </span>
        <div>
          <h2 id="submitted-next-title" className="submitted-next-title">
            Submitted
          </h2>
          <p className="submitted-next-line">
            {what} is with a manager for review. You can’t change it unless it is returned to you.
          </p>
        </div>
      </div>
      <p className="submitted-next-ask">What would you like to do next?</p>
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="submitted-next-actions">
        {primary ? (
          <Button type="button" size="sm" variant="primary" onClick={primary.run} disabled={busy}>
            {primary.label}
          </Button>
        ) : null}
        {others.map((choice) => (
          <Button
            key={choice.key}
            type="button"
            size="sm"
            variant="secondary"
            onClick={choice.run}
            disabled={busy}
          >
            {choice.label}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant={primary ? 'secondary' : 'primary'}
          onClick={() => router.push('/')}
          disabled={busy}
        >
          Today
        </Button>
        <Button type="button" size="sm" variant="quiet" onClick={onReview} disabled={busy}>
          Review
        </Button>
      </div>
    </Card>
  );
}
