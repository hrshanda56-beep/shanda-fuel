'use client';

import { useRef, useState } from 'react';
import type { ContextSelection } from '@/modules/context';
import { useToast } from '../../../design-system/feedback-provider';
import { Modal } from '../../../design-system/modal';
import { Button, EmptyState, Field, StatusBadge } from '../../../design-system/primitives';
import { formatTileMoney } from '../../reporting/format';
import styles from './cash-handover.module.css';
import {
  HANDOVER_STATE_LABELS,
  availableHandoverActions,
  describeHandover,
  handoverTone,
  type HandoverAction,
} from '../handover-view';
import { CashHandoverWizard, type CashHandoverValue } from './cash-handover-wizard';

export type HandoverSummary = {
  handoverId: string;
  fromLocationId: string;
  toLocationId: string;
  expectedAmount: string;
  countedAmount: string | null;
  variance: string | null;
  state: string;
  version: number;
  reason: string | null;
  resolutionNote: string | null;
  deliveredByMembershipId: string;
  deliveredByName: string;
  receivedByName: string | null;
  submittedAt: string | null;
};

type Props = {
  context: ContextSelection;
  handovers: readonly HandoverSummary[];
  locations: readonly { locationId: string; name: string }[];
  currentMembershipId: string;
  canSubmit: boolean;
  canAccept: boolean;
  canResolve: boolean;
  hidden: boolean;
  onChanged: () => Promise<void>;
  open: boolean;
  onClose: () => void;
};

const ACTION_LABELS: Readonly<Record<HandoverAction, string>> = {
  accept: 'I received this cash',
  resolve: 'Settle',
  withdraw: 'Withdraw',
};

/**
 * Cash changing hands inside a station: an attendant hands the day's cash to the supervisor, and
 * the supervisor hands it on to the admin or owner. Each step needs a different person to accept.
 * It opens as a side sheet from the Cash on hand card, with the hand-over form and whatever is
 * waiting to be accepted.
 */
export function CashHandoverSheet(props: Props) {
  const { context, handovers, locations, onChanged } = props;
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [settling, setSettling] = useState<string | null>(null);
  const [showList, setShowList] = useState(false);
  const keys = useRef(new Map<string, string>());
  const name = (id: string) => locations.find((l) => l.locationId === id)?.name ?? 'Unknown place';
  const money = (value: string) => (props.hidden ? '••••••' : formatTileMoney(value));

  async function send(payload: Record<string, unknown>, done: string): Promise<boolean> {
    const signature = JSON.stringify(payload);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch('/api/cash/commands', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        credentials: 'same-origin',
        body: JSON.stringify({ ...payload, context }),
      });
      const result = (await response.json()) as { message?: string };
      if (!response.ok) {
        const fallback =
          response.status === 403
            ? 'You are not allowed to do this one.'
            : 'That could not be saved. Nothing was changed.';
        setMessage({ tone: 'error', text: result.message || fallback });
        return false;
      }
      keys.current.delete(signature);
      setMessage({ tone: 'ok', text: done });
      await onChanged();
      return true;
    } catch {
      setMessage({ tone: 'error', text: 'We could not reach the server. Nothing was changed.' });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(value: CashHandoverValue) {
    const ok = await send(
      {
        commandType: 'SubmitCashHandover',
        fromLocationId: value.fromLocationId,
        toLocationId: value.toLocationId,
        expectedAmount: value.expectedAmount,
        countedAmount: value.countedAmount,
        ...(value.reason ? { reason: value.reason } : {}),
      },
      'Cash handed over. The other person now needs to accept it.',
    );
    if (ok) {
      toast.success('Cash handed over. The other person now needs to accept it.');
      props.onClose();
    }
  }

  async function act(handover: HandoverSummary, action: HandoverAction, note?: string) {
    const base = { handoverId: handover.handoverId, expectedVersion: handover.version };
    if (action === 'accept') {
      await send({ commandType: 'AcceptCashHandover', ...base }, 'Cash accepted.');
    } else if (action === 'withdraw') {
      await send({ commandType: 'CancelCashHandover', ...base }, 'Handover withdrawn.');
    } else if (
      await send(
        { commandType: 'ResolveCashHandover', ...base, resolutionNote: note },
        'Handover settled.',
      )
    ) {
      setSettling(null);
    }
  }

  const viewer = {
    membershipId: props.currentMembershipId,
    canAccept: props.canAccept,
    canResolve: props.canResolve,
    canSubmit: props.canSubmit,
  };
  const open = handovers.filter((h) => h.state === 'SUBMITTED' || h.state === 'DISPUTED');
  // Someone who can hand cash over sees only that wizard; what is waiting for them is one link away.
  const waitingForMe = open.filter((h) => availableHandoverActions(h, viewer).length > 0);
  const wizardOnly = props.canSubmit && !showList;
  const recent = handovers.filter((h) => h.state !== 'SUBMITTED' && h.state !== 'DISPUTED');

  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={props.canSubmit ? 'Hand over cash' : 'Cash handovers'}
      presentation="page"
      discardGuard
      backLabel="Cash"
      dismissible={!busy}
      className="cash-sheet"
    >
      {message ? (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className="field-hint">
          {message.text}
        </p>
      ) : null}

      {wizardOnly && props.open ? (
        <CashHandoverWizard
          locations={locations}
          busy={busy}
          money={money}
          onCancel={props.onClose}
          onSubmit={(value) => void submit(value)}
        />
      ) : null}

      {wizardOnly && waitingForMe.length > 0 ? (
        <button type="button" className="text-link" onClick={() => setShowList(true)}>
          {waitingForMe.length} waiting for you to accept
        </button>
      ) : null}

      {wizardOnly ? null : (
        <>
          {props.canSubmit ? (
            <button
              type="button"
              className="text-link text-link-back"
              onClick={() => setShowList(false)}
            >
              ← Hand over cash instead
            </button>
          ) : null}
          <section className={styles.waiting} aria-label="Waiting for action">
            <h3>Waiting for action</h3>
            {open.length === 0 ? (
              <EmptyState title="Nothing waiting" message="No cash is waiting to be accepted." />
            ) : (
              <ul className={styles.list} aria-label="Handovers waiting for action">
                {open.map((h) => (
                  <HandoverRow
                    key={h.handoverId}
                    handover={h}
                    from={name(h.fromLocationId)}
                    to={name(h.toLocationId)}
                    money={money}
                    actions={availableHandoverActions(h, viewer)}
                    busy={busy}
                    settling={settling === h.handoverId}
                    onStartSettle={() => setSettling(h.handoverId)}
                    onAct={(action, note) => void act(h, action, note)}
                  />
                ))}
              </ul>
            )}
          </section>

          {recent.length > 0 ? (
            <section className={styles.recent}>
              <h3>Last 14 days</h3>
              <ul className={styles.list} aria-label="Recent handovers">
                {recent.map((h) => (
                  <HandoverRow
                    key={h.handoverId}
                    handover={h}
                    from={name(h.fromLocationId)}
                    to={name(h.toLocationId)}
                    money={money}
                    actions={[]}
                    busy={busy}
                    settling={false}
                    onStartSettle={() => undefined}
                    onAct={() => undefined}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </Modal>
  );
}

function HandoverRow(props: {
  handover: HandoverSummary;
  from: string;
  to: string;
  money: (value: string) => string;
  actions: HandoverAction[];
  busy: boolean;
  settling: boolean;
  onStartSettle: () => void;
  onAct: (action: HandoverAction, note?: string) => void;
}) {
  const { handover: h } = props;
  const [note, setNote] = useState('');
  return (
    <li className={styles.row}>
      <div className={styles.rowTop}>
        <strong className={styles.amount}>
          {props.money(h.countedAmount ?? h.expectedAmount)}
        </strong>
        <StatusBadge tone={handoverTone(h.state)}>
          {HANDOVER_STATE_LABELS[h.state] ?? h.state}
        </StatusBadge>
      </div>
      {h.variance && h.variance !== '0' ? (
        <p className={styles.rowMeta}>Should have been {props.money(h.expectedAmount)}</p>
      ) : null}
      <p className={styles.rowText}>
        {describeHandover({
          from: props.from,
          to: props.to,
          deliveredByName: h.deliveredByName,
          receivedByName: h.receivedByName,
          state: h.state,
        })}
      </p>
      {h.reason ? <p className={styles.rowMeta}>Reason given: {h.reason}</p> : null}
      {h.resolutionNote ? (
        <p className={styles.rowMeta}>How it was settled: {h.resolutionNote}</p>
      ) : null}
      {props.settling ? (
        <div className="stack">
          <Field id={`settle-${h.handoverId}`} label="How was this settled?" required>
            <textarea
              id={`settle-${h.handoverId}`}
              rows={2}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
          <Button
            disabled={props.busy || note.trim().length < 3}
            onClick={() => props.onAct('resolve', note.trim())}
          >
            Save and settle
          </Button>
        </div>
      ) : props.actions.length === 0 ? null : (
        <div className={styles.rowActions}>
          {props.actions.map((action) => (
            <Button
              key={action}
              variant={action === 'withdraw' ? 'quiet' : 'secondary'}
              disabled={props.busy}
              onClick={() => (action === 'resolve' ? props.onStartSettle() : props.onAct(action))}
            >
              {ACTION_LABELS[action]}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}
