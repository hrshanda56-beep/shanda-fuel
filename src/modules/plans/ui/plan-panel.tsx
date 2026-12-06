'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useToast } from '@/design-system/feedback-provider';
import { Modal } from '@/design-system/modal';
import { Button, ErrorState, StatusBadge } from '@/design-system/primitives';
import { CardRow, CardRows, SectionCard } from '@/design-system/section-card';

import { INCLUDED_IN_EVERY_PLAN, PLAN_AUDIENCE, limitRows } from '../features';
import { StepUpDialog } from '../../setup/ui/step-up-dialog';
import {
  PLANS,
  SELF_SERVICE_PLAN_KEYS,
  planFitProblems,
  type PlanKey,
  type PlanUsage,
} from '../tiers';

function allowance(plan: PlanKey): string {
  const { maxStations, maxStaff } = PLANS[plan];
  const stations =
    maxStations === null
      ? 'As many stations as you need'
      : `Up to ${maxStations} ${maxStations === 1 ? 'station' : 'stations'}`;
  const staff = maxStaff === null ? 'any number of staff' : `${maxStaff} staff`;
  return `${stations} and ${staff}`;
}

/** The owner's plan page: what they are on, what they use, and a way to switch (DEC-065). */
export function PlanPanel({
  tenantId,
  current,
  usage,
}: {
  tenantId: string;
  current: PlanKey;
  usage: PlanUsage;
}) {
  const router = useRouter();
  const toast = useToast();
  const [target, setTarget] = useState<PlanKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verify, setVerify] = useState(false);

  const managed = current === 'UNLIMITED';
  const currentRank = SELF_SERVICE_PLAN_KEYS.indexOf(
    current as (typeof SELF_SERVICE_PLAN_KEYS)[number],
  );

  async function submit(plan: PlanKey, confirmed = false): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/plan', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tenantId, plan }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          typeof result === 'object' && result !== null && 'message' in result
            ? String((result as { message: unknown }).message)
            : 'The plan could not be changed.';
        throw new Error(message);
      }
      setTarget(null);
      toast.success(`You are now on the ${PLANS[plan].label} plan.`);
      router.refresh();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'The plan could not be changed.';
      if (!confirmed && /step-up/i.test(message)) setVerify(true);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  const problems = target ? planFitProblems(target, usage) : [];
  const goingUp = target ? SELF_SERVICE_PLAN_KEYS.indexOf(target as never) > currentRank : false;

  return (
    <>
      <SectionCard id="plan" title="Your plan">
        <CardRows label="Current plan">
          <CardRow
            title={PLANS[current].label}
            badge={<StatusBadge tone="positive">Current</StatusBadge>}
            detail={allowance(current)}
          />
          <CardRow
            title="What you use now"
            detail={`${usage.stations} ${usage.stations === 1 ? 'station' : 'stations'} and ${usage.staff} ${usage.staff === 1 ? 'staff member or invitation' : 'staff members and invitations'}`}
          />
        </CardRows>
      </SectionCard>
      <SectionCard
        id="plans"
        title="Choose your plan"
        note={
          managed
            ? 'Your plan was arranged with us. To change it, contact us.'
            : 'A bigger plan starts straight away. You are billed by invoice, and we will send it to you.'
        }
      >
        <ul className="plan-cards" aria-label="Plans">
          {SELF_SERVICE_PLAN_KEYS.map((key) => {
            const { maxStations, maxStaff } = PLANS[key];
            return (
              <li
                key={key}
                className="plan-card"
                data-plan={key}
                data-current={key === current ? 'true' : 'false'}
              >
                <div className="plan-card-head">
                  <h3 className="plan-card-name">{PLANS[key].label}</h3>
                  {key === current ? <StatusBadge tone="positive">Current</StatusBadge> : null}
                </div>
                <p className="plan-card-for">{PLAN_AUDIENCE[key]}</p>
                <p className="plan-card-size">
                  <span>
                    Up to {maxStations} {maxStations === 1 ? 'station' : 'stations'}
                  </span>
                  <span>Up to {maxStaff} staff</span>
                </p>
                <p className="plan-card-billing">Billed by invoice</p>
                {managed || key === current ? null : (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setError(null);
                      setTarget(key);
                    }}
                  >
                    {SELF_SERVICE_PLAN_KEYS.indexOf(key) > currentRank
                      ? `Upgrade to ${PLANS[key].label}`
                      : `Switch to ${PLANS[key].label}`}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </SectionCard>
      <SectionCard
        id="included"
        title="Key features"
        note="Every plan gives you the whole product. Plans differ only in how many stations and staff you can have."
      >
        <div className="plan-table-wrap">
          <table className="plan-table">
            <caption className="sr-only">What each plan includes</caption>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Feature</span>
                </th>
                {SELF_SERVICE_PLAN_KEYS.map((key) => (
                  <th key={key} scope="col" data-current={key === current ? 'true' : 'false'}>
                    {PLANS[key].label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {limitRows().map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  {row.values.map((value, index) => (
                    <td
                      key={SELF_SERVICE_PLAN_KEYS[index]}
                      data-current={SELF_SERVICE_PLAN_KEYS[index] === current ? 'true' : 'false'}
                    >
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {INCLUDED_IN_EVERY_PLAN.map((group) => (
              <tbody key={group.title}>
                <tr className="plan-table-group">
                  <th colSpan={4} scope="colgroup">
                    {group.title}
                  </th>
                </tr>
                {group.items.map((item) => (
                  <tr key={item}>
                    <th scope="row">{item}</th>
                    {SELF_SERVICE_PLAN_KEYS.map((key) => (
                      <td key={key} data-current={key === current ? 'true' : 'false'}>
                        <span className="plan-tick" role="img" aria-label="Included">
                          ✓
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </SectionCard>
      <Modal
        open={target !== null && !verify}
        onClose={() => !busy && setTarget(null)}
        title={target ? `Switch to ${PLANS[target].label}?` : 'Switch plan'}
        size="sm"
        dismissible={!busy}
      >
        {target ? (
          <div>
            {problems.length > 0 ? (
              <>
                <p>{PLANS[target].label} is too small for you right now.</p>
                <ul>
                  {problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
                <p>Reduce your usage first, then switch.</p>
                <Button variant="secondary" onClick={() => setTarget(null)}>
                  Close
                </Button>
              </>
            ) : (
              <>
                <p>
                  {PLANS[target].label}: {allowance(target)}.{' '}
                  {goingUp
                    ? 'It starts now and we will send you an invoice.'
                    : 'It starts now and your next invoice will reflect it.'}
                </p>
                {error ? <ErrorState message={error} /> : null}
                <Button disabled={busy} onClick={() => void submit(target)}>
                  {busy ? 'Switching…' : `Switch to ${PLANS[target].label}`}
                </Button>{' '}
                <Button variant="secondary" disabled={busy} onClick={() => setTarget(null)}>
                  Not now
                </Button>
              </>
            )}
          </div>
        ) : null}
      </Modal>
      <StepUpDialog
        open={verify}
        tenantId={tenantId}
        description="Changing your plan needs a fresh identity check first. Nothing changes until you confirm."
        confirmLabel="Confirm and continue"
        cancelledMessage="The check was cancelled or did not pass. Your plan was not changed."
        onVerified={() => {
          setVerify(false);
          if (target) void submit(target, true);
        }}
        onCancel={() => {
          setVerify(false);
          setError('The identity check was cancelled, so your plan was not changed.');
        }}
      />
    </>
  );
}
