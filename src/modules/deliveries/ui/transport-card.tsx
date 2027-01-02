'use client';

import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/design-system/modal';
import { isStepUpMessage } from '../../sales-documents/format';
import { StepUpDialog } from '../../setup/ui/step-up-dialog';
import { transportSummary } from './transport-fields';
import { TransportWizard, type TransportAnswers } from './transport-wizard';

/** The transport price on one delivery: read it, or enter and change it at any time. */
export function TransportCard({
  tenantId,
  stationId,
  deliveryId,
  price,
  transporter,
  receivedLitres,
  canEdit,
  lossOnTransportBill,
  onSaved,
}: {
  tenantId: string;
  stationId: string;
  deliveryId: string;
  price: {
    ratePerLitre: string | null;
    shortsAmount: string | null;
    updatedAt: string;
    transporterName: string | null;
  } | null;
  /** Who the delivery says carried it, if it says. */
  transporter: string | null;
  receivedLitres: string;
  canEdit: boolean;
  /** A loss claim already takes money off this transporter's account. */
  lossOnTransportBill: boolean;
  onSaved: () => void | Promise<void>;
}) {
  const saved = price?.ratePerLitre ? price.ratePerLitre.replace(/\.?0+$/, '') : '';
  const savedShorts = price?.shortsAmount ? price.shortsAmount.replace(/\.?0+$/, '') : '';
  const [editing, setEditing] = useState(false);
  const [transporters, setTransporters] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<TransportAnswers | null>(null);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const summary = transportSummary(receivedLitres, saved, savedShorts);

  const askWho = editing && !transporter;
  useEffect(() => {
    if (!askWho) return;
    const controller = new AbortController();
    fetch(`/api/inventory/suppliers?${new URLSearchParams({ tenantId, stationId })}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('failed'))))
      .then((body: { data: { name: string; providesTransport?: boolean }[] }) =>
        setTransporters(body.data.filter((row) => row.providesTransport).map((row) => row.name)),
      )
      // The box stays a text box if the list cannot be read.
      .catch(() => {});
    return () => controller.abort();
  }, [askWho, tenantId, stationId]);

  async function save(answers: TransportAnswers, confirmed = false) {
    const body = JSON.stringify({
      commandType: 'SetDeliveryTransportPrice',
      tenantId,
      stationId,
      deliveryId,
      ratePerLitre: answers.rate || null,
      shortsAmount: answers.shorts || null,
      // Refused if somebody else saved a price since this screen read it.
      expectedUpdatedAt: price?.updatedAt ?? null,
      ...(!transporter && answers.transporter ? { transporterName: answers.transporter } : {}),
    });
    if (attempt.current?.fingerprint !== body) {
      attempt.current = { fingerprint: body, key: crypto.randomUUID() };
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/deliveries/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.current.key },
        body,
      });
      if (!response.ok) {
        const failed = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(failed?.message ?? 'The price could not be saved. Try again.');
      }
      attempt.current = null;
      setEditing(false);
      await onSaved();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'The price could not be saved.';
      if (!confirmed && isStepUpMessage(message)) setRetry(answers);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="dd-section" aria-label="Transport charge">
      <div className="dd-section-head">
        <h3>Transport charge</h3>
        {canEdit ? (
          <button type="button" className="dd-link" onClick={() => setEditing(true)}>
            {saved ? 'Change the price' : 'Enter the price'}
          </button>
        ) : null}
      </div>
      {lossOnTransportBill ? (
        <p className="field-hint">
          A loss claim on this delivery is set to come off the transport bill. Do not enter the same
          loss as shorts.
        </p>
      ) : null}
      <p>
        {summary
          ? `${summary} (${saved} a litre, on litres received)`
          : 'No transport price entered.'}
      </p>
      <Modal
        open={editing}
        presentation="page"
        className="wizard-page-bare"
        title="Transport price"
        backLabel="The delivery"
        discardGuard
        onClose={() => {
          setError(null);
          setEditing(false);
        }}
      >
        <TransportWizard
          start={{
            delivered: '',
            transporter: price?.transporterName ?? '',
            rate: saved,
            shorts: savedShorts,
          }}
          received={receivedLitres}
          transporter={transporter}
          transporters={transporters}
          busy={busy}
          error={error}
          onCancel={() => setEditing(false)}
          onSave={(answers) => void save(answers)}
        />
      </Modal>
      <StepUpDialog
        open={retry !== null}
        tenantId={tenantId}
        description="This change needs a fresh identity check first. Nothing is saved until you confirm."
        confirmLabel="Confirm and continue"
        cancelledMessage="The check was cancelled or did not pass. Nothing was saved."
        onCancel={() => {
          setRetry(null);
          setError('The identity check was cancelled, so nothing was saved.');
        }}
        onVerified={() => {
          const answers = retry;
          setRetry(null);
          if (answers) void save(answers, true);
        }}
      />
    </section>
  );
}
