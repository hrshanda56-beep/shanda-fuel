'use client';

import { Icon } from '@/design-system/icons';
import { useState } from 'react';
import { Modal } from '@/design-system/modal';
import { Button, EmptyState, StatusBadge } from '@/design-system/primitives';
import { WizardConfirm } from '@/design-system/wizard-kit';
import { friendlyDate } from '../../sales-documents/format';
import type { ReleaseNoteFuelOption } from '../queries';
import { litresText } from '../sord';
import type { NoicSord, NoicSordScreen } from '../sord-queries';
import { SordWizard } from './sord-wizard';
import { useReleaseNoteCommand } from './use-release-note-command';
import styles from './release-notes.module.css';

function SordBadge({ sord }: { sord: NoicSord }) {
  if (sord.status === 'CANCELLED') return <StatusBadge tone="neutral">Cancelled</StatusBadge>;
  return Number(sord.leftLitres) > 0 ? (
    <StatusBadge tone="positive">{`${litresText(sord.leftLitres)} L left`}</StatusBadge>
  ) : (
    <StatusBadge tone="neutral">Used up</StatusBadge>
  );
}

export function SordPanel({
  tenantId,
  legalEntityId,
  screen,
  fuels,
  locations,
  today,
  open,
  lineId,
  canCreate,
  canCancel,
  onOpen,
  onOpenNote,
  onChanged,
}: {
  tenantId: string;
  legalEntityId: string;
  screen: NoicSordScreen;
  fuels: ReleaseNoteFuelOption[];
  locations: string[];
  today: string;
  /** "new", an S-ORD id, or null for the list. */
  open: string | null;
  /** The memo line a new record starts from, when there is one. */
  lineId: string | null;
  canCreate: boolean;
  canCancel: boolean;
  onOpen: (sord: string | null) => void;
  onOpenNote: (documentId: string) => void;
  onChanged: (message: string) => void;
}) {
  const sord = screen.sords.find((item) => item.id === open) ?? null;
  if (open === 'new' && canCreate && screen.waiting.length > 0) {
    return (
      <SordWizard
        tenantId={tenantId}
        legalEntityId={legalEntityId}
        screen={screen}
        fuels={fuels}
        locations={locations}
        today={today}
        initialLineId={lineId}
        onCancel={() => onOpen(null)}
        onSaved={(id) => {
          onOpen(id);
          onChanged('S-ORD saved. Release notes can now draw from it.');
        }}
      />
    );
  }
  if (sord) {
    return (
      <SordView
        key={`${sord.id}-${sord.version}`}
        tenantId={tenantId}
        legalEntityId={legalEntityId}
        sord={sord}
        canCancel={canCancel}
        onOpenNote={onOpenNote}
        onChanged={onChanged}
      />
    );
  }
  return (
    <div className={styles.page}>
      {canCreate && screen.waiting.length > 0 ? (
        <div className={styles.actions}>
          <Button onClick={() => onOpen('new')}>Record NOIC’s reply</Button>
        </div>
      ) : null}
      {screen.sords.length === 0 ? (
        <EmptyState
          title="No S-ORD numbers yet"
          message={
            screen.waiting.length > 0
              ? 'When NOIC replies to a memo, record the S-ORD number here.'
              : 'Make a NOIC memo first. NOIC’s reply is recorded against it.'
          }
        />
      ) : (
        <section className={styles.list} aria-label="S-ORD numbers">
          {screen.sords.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.row}
              onClick={() => onOpen(item.id)}
            >
              <span className={styles.rowMain}>
                <span className={styles.rowEyebrow}>{item.memoNumber}</span>
                <span className={styles.rowTitle}>{item.sordNumber}</span>
                <span className={styles.rowMeta}>
                  <span>{item.depotName}</span>
                  <span>{item.fuelType}</span>
                  <span>{friendlyDate(item.sordDate)}</span>
                </span>
              </span>
              <span className={styles.rowSide}>
                <SordBadge sord={item} />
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

function SordView({
  tenantId,
  legalEntityId,
  sord,
  canCancel,
  onOpenNote,
  onChanged,
}: {
  tenantId: string;
  legalEntityId: string;
  sord: NoicSord;
  canCancel: boolean;
  onOpenNote: (documentId: string) => void;
  onChanged: (message: string) => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const command = useReleaseNoteCommand(tenantId);

  return (
    <div className={styles.page}>
      {canCancel && sord.status === 'RECORDED' && sord.notes.length === 0 ? (
        <div className={styles.actions}>
          <Button variant="secondary" onClick={() => setCancelling(true)}>
            Cancel S-ORD
          </Button>
        </div>
      ) : null}
      <div className={styles.head}>
        <h2 className={styles.sectionTitle}>{sord.sordNumber}</h2>
        <SordBadge sord={sord} />
      </div>
      {sord.status === 'CANCELLED' ? (
        <p className={styles.waiting} role="status">
          {`Cancelled: ${sord.cancelReason ?? ''}`}
        </p>
      ) : null}
      <Modal
        open={cancelling}
        presentation="page"
        title="Cancel this S-ORD"
        onClose={() => setCancelling(false)}
      >
        <WizardConfirm
          title={`Cancel ${sord.sordNumber}?`}
          consequence="Use this when it was typed in wrongly. It stays on record and the memo line waits for a reply again."
          reason={{
            label: 'Why is it cancelled?',
            value: reason,
            onChange: setReason,
            required: true,
          }}
          confirmLabel="Cancel S-ORD"
          cancelLabel="Keep S-ORD"
          tone="warning"
          busy={command.busy}
          error={command.error}
          onConfirm={() =>
            void command.send(
              {
                commandType: 'CancelNoicSord',
                tenantId,
                legalEntityId,
                sordId: sord.id,
                expectedVersion: sord.version,
                reason: reason.trim(),
              },
              () => onChanged('S-ORD cancelled.'),
            )
          }
          onCancel={() => setCancelling(false)}
        />
        {command.stepUp}
      </Modal>
      <section className={styles.lineCard} aria-label="S-ORD details">
        <div className={styles.formGrid3}>
          {(
            [
              ['Litres on the S-ORD', `${litresText(sord.litres)} L`],
              ['Depot', sord.depotName],
              ['Fuel type', sord.fuelType],
              ['Date', friendlyDate(sord.sordDate)],
              ['Supplier', sord.supplierName],
              ['Release ref', sord.releaseRef],
              ['NOIC memo', sord.memoNumber],
              ['External Document No.', sord.externalDocNo ?? '—'],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className={styles.rowMain}>
              <span className={styles.rowEyebrow}>{label}</span>
              <span>{value}</span>
            </div>
          ))}
        </div>
      </section>
      {sord.notes.length > 0 ? (
        <section className={styles.list} aria-label="Release notes drawing from this S-ORD">
          {sord.notes.map((note) => (
            <button
              key={note.id}
              type="button"
              className={styles.row}
              onClick={() => onOpenNote(note.id)}
            >
              <span className={styles.rowMain}>
                <span className={styles.rowTitle}>{note.docNumber}</span>
                <span className={styles.rowMeta}>
                  <span>{friendlyDate(note.issueDate)}</span>
                </span>
              </span>
              <span className={styles.rowSide}>{`${litresText(note.litres)} L`}</span>
            </button>
          ))}
        </section>
      ) : null}
    </div>
  );
}
