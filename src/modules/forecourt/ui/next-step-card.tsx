'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useConfirm } from '../../../design-system/feedback-provider';
import { Button } from '../../../design-system/primitives';
import { DayShiftItem } from './day-shift-item';
import { dailyDayHref, dailyStepHref, overviewApiHref } from './daily-href';
import { dailyOperationsProblem } from './daily-operations-state';
import {
  canRunShift,
  dayShiftRows,
  nextStep,
  TRAIL,
  trailActions,
  type PrecedingCommand,
  type StepAction,
  type StepOverview,
} from './next-step';

/** Said after a step succeeds, so the card never changes without telling the person what happened. */
const DONE_MESSAGE: Record<string, string> = {
  OpenBusinessDay: 'Business day opened. Now start the first shift.',
  StartShift: 'Shift started. Now enter the figures.',
  CloseMeters: 'Meters closed.',
  CompleteShift: 'Shift closed.',
  CloseBusinessDay: 'Business day closed.',
};

/** The steps shown: closing the day is part of closing the shift, so it is not a step of its own. */
const SHOWN_STEPS = TRAIL.slice(0, 3);

type Props = Readonly<{
  tenantId: string;
  stationId: string;
  /** The day being worked on. Without it the card describes today's (default) day. */
  businessDayId?: string;
  /** Called after a command succeeds, so the page around the card can refresh too. */
  onChanged?: () => void;
  /** Sits inside another card (the dashboard's Daily operations) instead of being a card of its own. */
  embedded?: boolean;
}>;

/**
 * "Quick actions": one clear thing to do, with a button that does it. It reads the
 * same overview as the Daily Operations page and sends the same named commands.
 */
export function NextStepCard({
  tenantId,
  stationId,
  businessDayId,
  onChanged,
  embedded = false,
}: Props) {
  const confirm = useConfirm();
  const router = useRouter();
  const [overview, setOverview] = useState<StepOverview | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // Where the person can go to fix what stopped the step, when the refusal says.
  const [fixLink, setFixLink] = useState<{ label: string; href: string } | null>(null);
  // The action that is waiting for the person to say why, and what they have typed so far.
  const [askingReason, setAskingReason] = useState<StepAction | null>(null);
  const [reason, setReason] = useState('');
  // Set when the reason panel is closed without running, so focus goes back to the trigger button.
  const returnFocusToTrigger = useRef(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(overviewApiHref({ tenantId, stationId, businessDayId }), {
        cache: 'no-store',
      });
      if (!response.ok) {
        // No access, or the overview is unavailable: this card simply stays out of the way.
        setHidden(true);
        return;
      }
      setOverview((await response.json()) as StepOverview);
      setHidden(false);
    } catch {
      setHidden(true);
    }
  }, [tenantId, stationId, businessDayId]);

  useEffect(() => {
    if (askingReason) {
      document.getElementById('next-step-reason')?.focus();
    } else if (returnFocusToTrigger.current) {
      returnFocusToTrigger.current = false;
      document.getElementById('next-step-trigger')?.focus();
    }
  }, [askingReason]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  if (hidden || !overview || !canRunShift(overview)) return null;

  const step = nextStep(overview, { tenantId, stationId }, () => crypto.randomUUID());
  const { action } = step;
  const trail = trailActions(overview, { tenantId, stationId }, () => crypto.randomUUID());
  const shiftRows = dayShiftRows(overview, { tenantId, stationId }, () => crypto.randomUUID());
  // When closing the shift is refused, the usual fix is on the figures: point the way there.
  const closing =
    action?.kind === 'command' &&
    (action.commandType === 'CompleteShift' || action.commandType === 'CloseMeters');
  const figuresLink =
    trail[1]?.kind === 'link' ? { ...trail[1], href: dailyStepHref(trail[1].href, 1) } : null;

  function cancelReason() {
    returnFocusToTrigger.current = true;
    setAskingReason(null);
    setReason('');
    setError(undefined);
  }

  async function run(action: StepAction | null, givenReason?: string) {
    if (!action || action.kind !== 'command') return;
    let extra: Record<string, unknown> = {};
    if (action.askReason) {
      // The reason is asked on the card itself, never in a browser pop-up.
      if (givenReason === undefined) {
        setError(undefined);
        setAskingReason(action);
        return;
      }
      if (givenReason.trim().length < 5) {
        setError('Please write at least 5 letters saying why. The day was not closed.');
        return;
      }
      extra = { [action.askReason.field]: givenReason.trim() };
    }
    if (action.confirm) {
      // The first sentence is the question; anything after it says what will happen.
      const [question = action.confirm, ...rest] = action.confirm.split(/(?<=\?)\s+/);
      const agreed = await confirm({
        title: question,
        consequence: rest.join(' ') || 'This cannot be undone from here.',
        confirmLabel: action.label,
        tone: 'warning',
      });
      if (!agreed) return;
    }
    setAskingReason(null);
    setReason('');
    await send(
      action.commandType,
      action.values,
      action.subjectId,
      extra,
      action.before,
      action.after,
    );
  }

  async function post(
    commandType: string,
    values: Record<string, unknown>,
    subjectId: string,
    extra: Record<string, unknown> = {},
  ) {
    const response = await fetch('/api/forecourt/commands', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `next-step-${commandType}-${subjectId}-${crypto.randomUUID()}`,
      },
      body: JSON.stringify({ commandType, ...values, ...extra }),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        message?: string;
        code?: string;
        details?: Record<string, unknown>;
      };
      const problem = dailyOperationsProblem(response.status, body.code, body.message, {
        details: body.details,
        stationId,
        tenantId,
      });
      if (problem.fix?.kind === 'link') setFixLink(problem.fix);
      throw new Error(problem.message);
    }
  }

  async function send(
    commandType: string,
    values: Record<string, unknown>,
    subjectId: string,
    extra: Record<string, unknown> = {},
    before?: PrecedingCommand,
    after?: PrecedingCommand,
  ) {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    setFixLink(null);
    // Once the shift has started the page moves on; the button stays busy until it does, so a second
    // press cannot start the same shift again.
    let leaving = false;
    try {
      // Opening the day comes first; if the shift then fails, the day stays open and the
      // refreshed card offers the shift on its own.
      if (before) await post(before.commandType, before.values, before.subjectId);
      await post(commandType, values, subjectId, after ? {} : extra);
      if (after) await post(after.commandType, after.values, after.subjectId, extra);
      if (commandType === 'StartShift') {
        // A shift that has just started needs its opening readings, which the page asks for first.
        leaving = true;
        router.push(
          dailyDayHref({
            tenantId,
            stationId,
            businessDayId: String(values.businessDayId),
            shiftId: String(values.shiftId),
          }),
        );
        return;
      }
      setNotice(after ? DONE_MESSAGE[after.commandType] : DONE_MESSAGE[commandType]);
      await load();
      onChanged?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not go through.');
      await load();
    } finally {
      if (!leaving) setBusy(false);
    }
  }

  return (
    <section
      className={embedded ? 'next-step next-step--embedded' : 'next-step'}
      aria-labelledby="next-step-title"
      data-done={step.stage === null || undefined}
    >
      {/* Inside the dashboard card the button says what to do, so the title is only for screen readers. */}
      <h2 id="next-step-title" className={embedded && action ? 'visually-hidden' : undefined}>
        {step.title}
      </h2>
      {notice ? (
        <p className="next-step-detail" role="status">
          ✓ {notice}
        </p>
      ) : null}
      {step.detail && !embedded ? <p className="next-step-detail">{step.detail}</p> : null}
      {error ? (
        <div className="next-step-problem" role="alert">
          <p className="next-step-problem-text">{error}</p>
          {fixLink || (closing && figuresLink) ? (
            <a
              className="button button-primary next-step-problem-fix"
              href={fixLink ? fixLink.href : figuresLink!.href}
            >
              {fixLink ? fixLink.label : 'Fix the figures'}
            </a>
          ) : null}
        </div>
      ) : null}
      {action?.kind === 'link' ? (
        <a className="button button-primary next-step-action" href={action.href}>
          {action.label}
        </a>
      ) : null}
      {askingReason?.kind === 'command' && askingReason.askReason ? (
        <div
          className="field"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !busy) {
              event.stopPropagation();
              cancelReason();
            }
          }}
        >
          <label htmlFor="next-step-reason">{askingReason.askReason.question}</label>
          <textarea
            id="next-step-reason"
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="next-step-reason-actions">
            <Button variant="secondary" onClick={cancelReason} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="next-step-action"
              onClick={() => void run(askingReason, reason)}
              loading={busy}
            >
              {askingReason.askReason.confirmLabel ?? askingReason.label}
            </Button>
          </div>
        </div>
      ) : action?.kind === 'command' && !(error && fixLink) ? (
        <Button
          id={action.askReason ? 'next-step-trigger' : undefined}
          variant={error && closing ? 'secondary' : 'primary'}
          className="next-step-action"
          onClick={() => void run(action)}
          loading={busy}
        >
          {action.label}
        </Button>
      ) : null}
      <ol
        className="next-step-trail"
        aria-label="Quick actions for the day"
        hidden={embedded || undefined}
      >
        {SHOWN_STEPS.map((label, index) => {
          const stage = step.stage === null ? null : Math.min(step.stage, SHOWN_STEPS.length - 1);
          const state =
            stage === null || index < stage ? 'done' : index === stage ? 'current' : undefined;
          // Closing the shift and closing the day are one step for the person.
          const item = trail[index] ?? (index === SHOWN_STEPS.length - 1 ? trail[3] : null) ?? null;
          const content = (
            <>
              <span aria-hidden="true">{state === 'done' ? '✓' : index + 1}</span>
              {label}
            </>
          );
          return (
            <li key={label} data-state={state}>
              {item?.kind === 'link' ? (
                <a href={item.href}>{content}</a>
              ) : item?.kind === 'command' ? (
                <button type="button" disabled={busy} onClick={() => void run(item)}>
                  {content}
                </button>
              ) : (
                <span className="next-step-chip" aria-disabled="true">
                  {content}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {shiftRows.length >= 2 ? (
        <div className="next-step-shifts">
          <h3>Shifts on this day</h3>
          <ul className="operations-list" aria-label="Shifts on this day">
            {shiftRows.map((row) => (
              <DayShiftItem
                key={row.key}
                row={row}
                note={row.note}
                action={
                  row.action ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy || row.blocked}
                      onClick={() => void run(row.action)}
                    >
                      {row.startLabel}
                    </Button>
                  ) : null
                }
              />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
