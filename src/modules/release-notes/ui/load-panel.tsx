'use client';

import { useState } from 'react';
import { Icon } from '@/design-system/icons';
import { Modal } from '@/design-system/modal';
import { Button, EmptyState, ErrorState, Field, StatusBadge } from '@/design-system/primitives';
import { WizardConfirm } from '@/design-system/wizard-kit';
import { transportSummary } from '../../deliveries/ui/transport-fields';
import { TransportWizard, type TransportAnswers } from '../../deliveries/ui/transport-wizard';
import { friendlyDate } from '../../sales-documents/format';
import type { CustomerLoad, CustomerLoadScreen } from '../load-queries';
import type { ReleaseNoteFuelOption, ReleaseNoteRegister } from '../queries';
import { litresText } from '../sord';
import { LoadWizard } from './load-wizard';
import { useReleaseNoteCommand } from './use-release-note-command';
import styles from './release-notes.module.css';

function LoadBadge({ load }: { load: CustomerLoad }) {
  if (load.status === 'CANCELLED') return <StatusBadge tone="neutral">Cancelled</StatusBadge>;
  return load.litresDelivered === null ? (
    <StatusBadge tone="neutral">On the way</StatusBadge>
  ) : (
    <StatusBadge tone="positive">Delivered</StatusBadge>
  );
}

/** Loads that go from the depot straight to a customer. They never change tank stock. */
export function LoadPanel({
  tenantId,
  legalEntityId,
  screen,
  register,
  fuels,
  customers,
  locations,
  today,
  open,
  canCreate,
  canCancel,
  onOpen,
  onChanged,
}: {
  tenantId: string;
  legalEntityId: string;
  screen: CustomerLoadScreen;
  register: ReleaseNoteRegister;
  fuels: ReleaseNoteFuelOption[];
  customers: { customerId: string; name: string }[];
  locations: string[];
  today: string;
  /** "new", a delivery id, or null for the list. */
  open: string | null;
  canCreate: boolean;
  canCancel: boolean;
  onOpen: (load: string | null) => void;
  onChanged: (message: string) => void;
}) {
  if (open === 'new' && canCreate) {
    return (
      <LoadWizard
        tenantId={tenantId}
        legalEntityId={legalEntityId}
        screen={screen}
        register={register}
        fuels={fuels}
        customers={customers}
        locations={locations}
        today={today}
        onCancel={() => onOpen(null)}
        onSaved={(id) => {
          onOpen(id);
          onChanged('Customer delivery saved. Your tank stock did not change.');
        }}
      />
    );
  }
  const load = screen.loads.find((item) => item.id === open) ?? null;
  if (load) {
    return (
      <LoadView
        key={`${load.id}-${load.version}`}
        tenantId={tenantId}
        legalEntityId={legalEntityId}
        load={load}
        transporters={register.transporters}
        canEdit={canCreate}
        canCancel={canCancel}
        onChanged={onChanged}
      />
    );
  }
  return (
    <div className={styles.page}>
      {canCreate ? (
        <div className={styles.actions}>
          <Button onClick={() => onOpen('new')}>Record a customer delivery</Button>
        </div>
      ) : null}
      {screen.loads.length === 0 ? (
        <EmptyState
          title="No customer deliveries yet"
          message="Record fuel that goes from the depot straight to a customer. Your tank stock does not change."
        />
      ) : (
        <section className={styles.list} aria-label="Customer deliveries">
          {screen.loads.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.row}
              onClick={() => onOpen(item.id)}
            >
              <span className={styles.rowMain}>
                <span className={styles.rowEyebrow}>{item.deliveryNoteNumber}</span>
                <span className={styles.rowTitle}>{item.customerName}</span>
                <span className={styles.rowMeta}>
                  <span>{item.destination}</span>
                  <span>{`${litresText(item.litresLoaded)} L ${item.fuelName}`}</span>
                  <span>{friendlyDate(item.loadDate)}</span>
                </span>
              </span>
              <span className={styles.rowSide}>
                <LoadBadge load={item} />
              </span>
              <span className={styles.rowGo} aria-hidden="true">
                <Icon name="chevron-right" size="sm" />
              </span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}

function LoadView({
  tenantId,
  legalEntityId,
  load,
  transporters,
  canEdit,
  canCancel,
  onChanged,
}: {
  tenantId: string;
  legalEntityId: string;
  load: CustomerLoad;
  transporters: readonly string[];
  canEdit: boolean;
  canCancel: boolean;
  onChanged: (message: string) => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(false);
  const command = useReleaseNoteCommand(tenantId);
  const recorded = load.status === 'RECORDED';
  const savedDelivered = load.litresDelivered?.replace(/\.?0+$/, '') ?? '';
  const savedRate = load.ratePerLitre?.replace(/\.?0+$/, '') ?? '';
  const savedShorts = load.shortsAmount?.replace(/\.?0+$/, '') ?? '';
  const summary = transportSummary(load.litresDelivered, savedRate, savedShorts);

  function save(answers: TransportAnswers) {
    void command.send(
      {
        commandType: 'SetCustomerLoadTransport',
        tenantId,
        legalEntityId,
        loadId: load.id,
        expectedVersion: load.version,
        litresDelivered: answers.delivered || null,
        ratePerLitre: answers.rate || null,
        shortsAmount: answers.shorts || null,
        transporterName: load.transporterName ? null : answers.transporter || null,
      },
      () => {
        setEditing(false);
        onChanged('Saved.');
      },
    );
  }

  const facts: readonly (readonly [string, string | null])[] = [
    ['Customer', load.customerName],
    ['Going to', load.destination],
    ['Delivery note number', load.deliveryNoteNumber],
    ['Date', friendlyDate(load.loadDate)],
    ['Fuel', load.fuelName],
    ['Litres loaded', `${litresText(load.litresLoaded)} L`],
    ['Litres delivered', load.litresDelivered ? `${litresText(load.litresDelivered)} L` : null],
    ['Supplier', load.supplierName],
    ['Depot', load.depotName],
    ['S-ORD number', load.sordNumber],
    ['Transporter', load.transporterName],
    ['Truck registration', load.truckReg],
    ['Driver', load.driverName],
    ['Transport charge', summary],
  ];

  return (
    <div className={styles.page}>
      {recorded && (canEdit || canCancel) ? (
        <div className={styles.actions}>
          {canEdit ? (
            <Button onClick={() => setEditing(true)}>Delivered litres and transport price</Button>
          ) : null}
          {canCancel ? (
            <Button variant="secondary" onClick={() => setCancelling(true)}>
              Cancel delivery
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className={styles.head}>
        <h2 className={styles.sectionTitle}>{load.customerName}</h2>
        <LoadBadge load={load} />
      </div>
      {!recorded ? (
        <p className={styles.waiting} role="status">
          <span>Cancelled:</span> {load.cancelReason ?? ''}
        </p>
      ) : null}
      <dl className="dd-lines dd-lines-3">
        {facts.map(([label, value]) => (
          <div key={label} className="dd-line">
            <dt>{label}</dt>
            <dd>{value ?? 'Not given'}</dd>
          </div>
        ))}
      </dl>
      <Modal
        open={editing}
        presentation="page"
        className="wizard-page-bare"
        title="Delivered litres and transport price"
        backLabel="The delivery"
        discardGuard
        onClose={() => {
          command.setError(null);
          setEditing(false);
        }}
      >
        <TransportWizard
          start={{
            delivered: savedDelivered,
            transporter: '',
            rate: savedRate,
            shorts: savedShorts,
          }}
          loaded={load.litresLoaded}
          transporter={load.transporterName}
          transporters={transporters}
          busy={command.busy}
          error={command.error}
          onCancel={() => setEditing(false)}
          onSave={save}
        />
      </Modal>
      <Modal
        open={cancelling}
        presentation="page"
        title="Cancel this delivery"
        onClose={() => setCancelling(false)}
      >
        <WizardConfirm
          title={`Cancel ${load.deliveryNoteNumber}?`}
          consequence="Use this when it was entered by mistake. It stays on record and is left out of the transport report."
          reason={{
            label: 'Why is it cancelled?',
            value: reason,
            onChange: setReason,
            required: true,
          }}
          confirmLabel="Cancel delivery"
          cancelLabel="Keep delivery"
          tone="warning"
          busy={command.busy}
          error={command.error}
          onCancel={() => setCancelling(false)}
          onConfirm={() =>
            void command.send(
              {
                commandType: 'CancelCustomerLoad',
                tenantId,
                legalEntityId,
                loadId: load.id,
                expectedVersion: load.version,
                reason: reason.trim(),
              },
              () => onChanged('The delivery was cancelled.'),
            )
          }
        />
      </Modal>
      {command.stepUp}
    </div>
  );
}
