'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { Button } from '@/design-system/primitives';
import { formatBusinessDate } from '@/design-system/formatters';
import { stationLocalToInstant } from '@/platform/domain/business-time';
import {
  WizardActions,
  WizardCard,
  WizardChoice,
  WizardChoices,
  WizardNotice,
  WizardStep,
  WizardSummary,
  WizardSummaryRow,
  useWizard,
} from '@/design-system/wizard';

import { FLOOR_NOTE } from '@/platform/domain/recording-floor';

import type { PastDaysData } from '../past-days';
import { dateChoice, dayCoverage, recordedDayLine, shiftChoices } from '../past-day-shifts';
import { dailyOperationsProblem } from './daily-operations-state';
import { dailyDayHref } from './daily-href';
import { openShiftAction } from './next-step';
import { addDays, PAST_DAY_SUPERVISOR_DAYS } from '../past-day-rules';
import { lockClosedDays, useLockVerification } from './lock-days';

type Step = 'pick' | 'shift' | 'check';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const monthLabel = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

/** "Record a past day": pick a missing day, check it, then carry on in Daily Operations for that day. */
export function PastDaysWorkspace({
  tenantId,
  stationId,
  data,
}: {
  tenantId: string;
  stationId: string;
  data: PastDaysData;
}) {
  const router = useRouter();
  const [date, setDate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const daily = (extra: Record<string, string> = {}) =>
    `/operations/daily?${new URLSearchParams({ tenantId, stationId, ...extra })}`;
  const [templateId, setTemplateId] = useState<string | null>(null);
  const templates = data.shiftTemplates;
  const severalShifts = templates.length > 1;
  const dayByDate = new Map(data.days.map((day) => [day.date, day]));
  const coverageOf = (day: string) => dayCoverage(templates, dayByDate.get(day)?.shifts ?? []);
  // A day that has some of the station's shifts, but not all: it is added to, not started over.
  const existingDay =
    date && severalShifts && coverageOf(date).state === 'partial' ? dayByDate.get(date) : undefined;
  const recordedHere = new Set(
    coverageOf(date ?? '')
      .items.filter((item) => item.recorded)
      .map((item) => item.id),
  );
  const selectable = templates.filter((template) => !recordedHere.has(template.id));
  // With one shift there is nothing to ask; with several, the person says which one they recorded.
  // On a day that already exists the shift is the last question: Continue starts it.
  const sequence: readonly Step[] = existingDay
    ? ['pick', 'shift']
    : severalShifts
      ? ['pick', 'shift', 'check']
      : ['pick', 'check'];
  const chosenTemplate =
    selectable.find((template) => template.id === templateId) ??
    (templates.length === 1
      ? templates[0]
      : existingDay && selectable.length === 1
        ? selectable[0]
        : undefined);
  const wizard = useWizard<Step>({
    start: 'pick',
    sequence,
    onCancel: () => router.push(daily()),
  });

  // Every day the person can reach, grouped by month so 340 days stay easy to use.
  const reachStart = data.canGoBack
    ? data.earliestDay
    : addDays(data.today, -PAST_DAY_SUPERVISOR_DAYS) > data.earliestDay
      ? addDays(data.today, -PAST_DAY_SUPERVISOR_DAYS)
      : data.earliestDay;
  const reachDays: string[] = [];
  for (let d = reachStart; d < data.today; d = addDays(d, 1)) reachDays.push(d);
  const addedSet = new Set(data.addedDates);
  const monthKeys = [...new Set(reachDays.map((d) => d.slice(0, 7)))].reverse();
  const newestMissing = data.missing.at(-1);
  const [monthChoice, setMonthChoice] = useState<string | null>(null);
  const month = monthChoice ?? newestMissing?.slice(0, 7) ?? monthKeys[0] ?? '';
  const monthDays = reachDays.filter((d) => d.startsWith(month)).reverse();
  // With several shifts, a day that has only some of them can still be added to.
  const partialDays = severalShifts
    ? reachDays.filter((d) => addedSet.has(d) && coverageOf(d).state === 'partial')
    : [];

  async function record() {
    if (!date) return;
    setBusy(true);
    setProblem(null);
    const businessDayId = crypto.randomUUID();
    try {
      const response = await fetch('/api/forecourt/commands', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `past-day-${businessDayId}`,
        },
        body: JSON.stringify({
          commandType: 'OpenPastBusinessDay',
          tenantId,
          stationId,
          businessDayId,
          businessDate: date,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        setProblem(body.message ?? 'The day could not be started. Nothing was saved. Try again.');
        return;
      }
      // Straight on to the shift: start it for that day, then the shift screens ask who was on duty.
      const plannedStartAt = chosenTemplate?.startTime
        ? stationLocalToInstant(
            `${date}T${chosenTemplate.startTime.slice(0, 5)}`,
            data.timezone,
          )?.toISOString()
        : undefined;
      if (!chosenTemplate || !plannedStartAt) {
        // No shift can be started for them; the day is recorded, so carry on from its page.
        router.push(daily({ businessDayId }));
        return;
      }
      const shiftId = crypto.randomUUID();
      const started = await fetch('/api/forecourt/commands', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `past-day-shift-${shiftId}`,
        },
        body: JSON.stringify({
          commandType: 'StartShift',
          tenantId,
          stationId,
          businessDayId,
          shiftId,
          expectedVersion: 0,
          plannedStartAt,
          shiftTemplateId: chosenTemplate.id,
        }),
      });
      if (!started.ok) {
        router.push(daily({ businessDayId }));
        return;
      }
      router.push(daily({ businessDayId, shiftId }));
    } catch {
      setProblem('The day could not be started. Check the connection, then try again.');
    } finally {
      setBusy(false);
    }
  }

  const verifyIdentity = useLockVerification();
  const [locking, setLocking] = useState(false);
  const [lockNote, setLockNote] = useState<string | null>(null);
  const closedDays = data.recorded.filter((day) => day.state === 'CLOSED');

  async function lockAll() {
    setLocking(true);
    setLockNote(null);
    try {
      await verifyIdentity(tenantId);
      const outcomes = await lockClosedDays({ tenantId, stationId }, closedDays);
      const locked = outcomes.filter((outcome) => outcome.locked).length;
      const skipped = outcomes.filter((outcome) => !outcome.locked);
      setLockNote(
        skipped.length === 0
          ? `Locked ${locked} ${locked === 1 ? 'day' : 'days'}.`
          : `Locked ${locked} of ${outcomes.length}. ${skipped.length} could not be locked: ${
              skipped[0]?.message ?? 'open that day to see why.'
            }`,
      );
      router.refresh();
    } catch (caught) {
      setLockNote(
        caught instanceof Error
          ? caught.message
          : 'The days could not be locked. Nothing was changed.',
      );
    } finally {
      setLocking(false);
    }
  }

  const [goLive, setGoLive] = useState(data.goLiveDate ?? '');
  const [goLiveBusy, setGoLiveBusy] = useState(false);
  const [goLiveNote, setGoLiveNote] = useState<string | null>(null);

  async function saveGoLive() {
    setGoLiveBusy(true);
    setGoLiveNote(null);
    try {
      const response = await fetch('/api/forecourt/commands', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `go-live-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({
          commandType: 'SetStationGoLiveDate',
          tenantId,
          stationId,
          goLiveDate: goLive || null,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        setGoLiveNote(body.message ?? 'The start date could not be saved. Try again.');
        return;
      }
      setGoLiveNote('Saved.');
      router.refresh();
    } catch {
      setGoLiveNote('The start date could not be saved. Check the connection, then try again.');
    } finally {
      setGoLiveBusy(false);
    }
  }

  /** Adds the chosen shift to a day that already exists: the same start the day page's button sends. */
  async function startOnExistingDay() {
    if (!date || !existingDay || !chosenTemplate) return;
    const startsAt = chosenTemplate.startTime
      ? stationLocalToInstant(`${date}T${chosenTemplate.startTime.slice(0, 5)}`, data.timezone)
      : null;
    if (!chosenTemplate.startTime || !startsAt) {
      setProblem('This shift has no start time. Set one in Settings, then start it.');
      return;
    }
    const action = openShiftAction(
      { tenantId, stationId },
      existingDay.id,
      {
        id: chosenTemplate.id,
        name: chosenTemplate.name,
        startTime: chosenTemplate.startTime.slice(0, 5),
        startsAt,
        openNow: true,
      },
      () => crypto.randomUUID(),
    );
    setBusy(true);
    setProblem(null);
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
        setProblem(
          dailyOperationsProblem(response.status, body.code, body.message, {
            details: body.details,
            stationId,
            tenantId,
          }).message,
        );
        return;
      }
      // The new shift needs its opening readings, which its own screen asks for first.
      router.push(
        dailyDayHref({
          tenantId,
          stationId,
          businessDayId: existingDay.id,
          shiftId: String(action.values.shiftId),
        }),
      );
    } catch {
      setProblem('The shift could not be started. Check the connection, then try again.');
    } finally {
      setBusy(false);
    }
  }

  const [view, setView] = useState<'main' | 'start' | 'recorded'>('main');
  const subWizard = { position: 1, total: 0, captureHeading: wizard.captureHeading };
  const backButton = (
    <div>
      <Button type="button" variant="quiet" onClick={() => setView('main')}>
        Back
      </Button>
    </div>
  );

  /** Directly under the page heading, so the days already recorded are easy to find. */
  const recordedLink =
    data.recorded.length > 0 ? (
      <div className="ops-wizard-links past-days-links">
        <Button type="button" variant="quiet" onClick={() => setView('recorded')}>
          See days already recorded
        </Button>
      </div>
    ) : null;
  /** A quiet link to the start-date screen, so the main screen asks one thing only. */
  const sideLinks = data.canGoBack ? (
    <div className="ops-wizard-links past-days-links">
      <Button type="button" variant="quiet" onClick={() => setView('start')}>
        Station start date
      </Button>
    </div>
  ) : null;

  if (view === 'start' && data.canGoBack) {
    return (
      <WizardCard>
        <WizardStep
          wizard={subWizard}
          title="When did this station start?"
          hint="Days before it cannot be recorded. Leave it empty to allow days back to 01 Jan 2026. Nothing before 01 Jan 2026 can be recorded."
        >
          <label>
            Start date
            <input
              type="date"
              value={goLive}
              max={data.today}
              onChange={(event) => setGoLive(event.target.value)}
            />
          </label>
          {goLive && goLive < '2026-01-01' ? (
            <p className="panel-detail" role="status">
              {FLOOR_NOTE}
            </p>
          ) : null}
          {goLiveNote ? (
            <p className="panel-detail" role="status">
              {goLiveNote}
            </p>
          ) : null}
          <WizardActions
            wizard={{ atStart: false, back: () => setView('main') }}
            onContinue={() => void saveGoLive()}
            continueLabel="Save start date"
            busy={goLiveBusy}
          />
        </WizardStep>
      </WizardCard>
    );
  }

  if (view === 'recorded' && data.recorded.length > 0) {
    return (
      <WizardCard>
        <WizardStep wizard={subWizard} title="Days already recorded">
          <ul>
            {data.recorded.map((day) => (
              <li key={day.id}>
                <a href={daily({ businessDayId: day.id })}>
                  {formatBusinessDate(day.date)}
                  {severalShifts
                    ? ` · ${recordedDayLine(dayCoverage(templates, dayByDate.get(day.date)?.shifts ?? []))}`
                    : ''}
                </a>
              </li>
            ))}
          </ul>
          {data.canGoBack && closedDays.length > 0 ? (
            <>
              <p className="panel-detail">
                {closedDays.length} added {closedDays.length === 1 ? 'day is' : 'days are'} closed
                and ready to lock. You will be asked to confirm it is you once.
              </p>
              <div>
                <Button type="button" onClick={() => void lockAll()} disabled={locking}>
                  {closedDays.length === 1
                    ? 'Lock this day'
                    : `Lock all ${closedDays.length} closed days`}
                </Button>
              </div>
            </>
          ) : null}
          {lockNote ? (
            <p className="panel-detail" role="status">
              {lockNote}
            </p>
          ) : null}
          {backButton}
        </WizardStep>
      </WizardCard>
    );
  }

  if (!data.canRecord) {
    return (
      <WizardCard>
        {recordedLink}
        <WizardNotice>
          Only a supervisor or the owner can record a past day. Ask one of them to do it.
        </WizardNotice>
        {sideLinks}
      </WizardCard>
    );
  }

  if (data.missing.length === 0 && partialDays.length === 0) {
    return (
      <WizardCard>
        {recordedLink}
        <WizardNotice>
          {data.goLiveDate
            ? `Every day since ${formatBusinessDate(data.goLiveDate)} already has a record.`
            : 'Every day you can record already has a record.'}
        </WizardNotice>
        <div>
          <Button type="button" onClick={() => router.push(daily())}>
            Back to Daily Operations
          </Button>
        </div>
        {sideLinks}
      </WizardCard>
    );
  }

  return (
    <WizardCard>
      {wizard.step === 'pick' ? recordedLink : null}
      {wizard.step === 'pick' ? (
        <WizardStep
          wizard={wizard}
          title="Which day do you want to record?"
          hint={
            data.canGoBack
              ? 'These days have no record yet.'
              : 'These days have no record yet. For anything older, ask the owner.'
          }
        >
          {data.startBeforeFloor ? <WizardNotice>{FLOOR_NOTE}</WizardNotice> : null}
          <label>
            Month
            <select
              value={month}
              onChange={(event) => {
                setMonthChoice(event.target.value);
                setDate(null);
              }}
            >
              {monthKeys.map((key) => (
                <option key={key} value={key}>
                  {monthLabel(key)}
                </option>
              ))}
            </select>
          </label>
          <WizardChoices label="Day to record">
            {monthDays.map((day) => {
              const added = addedSet.has(day);
              // With several shifts a day is "added" only once every shift is on it.
              const coverage = severalShifts && added ? coverageOf(day) : null;
              const choice = dateChoice(added, coverage);
              return (
                <WizardChoice
                  key={day}
                  id={`past-day-${day}`}
                  name="past-day"
                  checked={date === day}
                  disabled={choice.disabled}
                  detail={choice.detail}
                  onPick={() => setDate(day)}
                >
                  {formatBusinessDate(day)}
                </WizardChoice>
              );
            })}
          </WizardChoices>
          {templates.length === 1 ? (
            <p className="panel-detail">
              <Link
                className="text-link"
                href={`/settings?${new URLSearchParams({ tab: 'stations', setup: stationId }).toString()}`}
              >
                Need a night shift? Add one in Settings
              </Link>
            </p>
          ) : null}
          {wizard.problem ? <WizardNotice>{wizard.problem}</WizardNotice> : null}
          <WizardActions
            wizard={wizard}
            onContinue={() =>
              date
                ? wizard.go(severalShifts ? 'shift' : 'check')
                : wizard.setProblem('Choose a day to continue.')
            }
          />
        </WizardStep>
      ) : wizard.step === 'shift' ? (
        <WizardStep wizard={wizard} title="Which shift was it?">
          <WizardChoices label="Shift">
            {shiftChoices(coverageOf(date ?? '')).map((choice) => (
              <WizardChoice
                key={choice.id}
                id={`past-shift-${choice.id}`}
                name="past-shift"
                checked={chosenTemplate?.id === choice.id}
                disabled={choice.disabled}
                detail={choice.detail}
                onPick={() => setTemplateId(choice.id)}
              >
                {templates.find((template) => template.id === choice.id)?.name ?? choice.name}
              </WizardChoice>
            ))}
          </WizardChoices>
          {problem ? <WizardNotice>{problem}</WizardNotice> : null}
          {wizard.problem ? <WizardNotice>{wizard.problem}</WizardNotice> : null}
          <WizardActions
            wizard={wizard}
            busy={busy}
            onContinue={() =>
              !chosenTemplate
                ? wizard.setProblem('Choose a shift to continue.')
                : existingDay
                  ? void startOnExistingDay()
                  : wizard.go('check')
            }
          />
        </WizardStep>
      ) : (
        <WizardStep
          wizard={wizard}
          title="Check this day"
          hint="Nothing is saved until you confirm."
        >
          <WizardSummary>
            <WizardSummaryRow
              label="Day to record"
              onChange={() => wizard.change('pick')}
              changeLabel="Change"
            >
              {date ? formatBusinessDate(date) : '—'}
            </WizardSummaryRow>
            {chosenTemplate ? (
              <WizardSummaryRow
                label="Shift"
                onChange={() => wizard.change('shift')}
                changeLabel="Change"
              >
                {chosenTemplate.name}
              </WizardSummaryRow>
            ) : null}
          </WizardSummary>
          <WizardNotice>
            This day will be marked as added late, with your name and today’s date. You will then
            enter who was on shift and its figures the same way as on a normal day.
          </WizardNotice>
          {problem ? <WizardNotice>{problem}</WizardNotice> : null}
          <WizardActions
            wizard={wizard}
            onContinue={() => void record()}
            continueLabel="Start recording this day"
            busy={busy}
          />
        </WizardStep>
      )}
      {wizard.step === 'pick' ? sideLinks : null}
    </WizardCard>
  );
}
