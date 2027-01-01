'use client';

import { useState } from 'react';
import { Modal } from '@/design-system/modal';
import { Button, EmptyState, StatusBadge } from '@/design-system/primitives';
import { WizardConfirm } from '@/design-system/wizard-kit';
import { friendlyDate } from '../../sales-documents/format';
import { plainQuantity } from '../memo-refs';
import type { NoicMemo, NoicMemoScreen } from '../memo-queries';
import type { ReleaseNoteFuelOption } from '../queries';
import { MemoWizard } from './memo-wizard';
import { useReleaseNoteCommand } from './use-release-note-command';
import styles from './release-notes.module.css';

export function MemoPanel({
  tenantId,
  legalEntityId,
  screen,
  fuels,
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
  screen: NoicMemoScreen;
  fuels: ReleaseNoteFuelOption[];
  /** Depot names to choose from. */
  locations: string[];
  today: string;
  /** "new", a memo id, or null for the list. */
  open: string | null;
  canCreate: boolean;
  canCancel: boolean;
  onOpen: (memo: string | null) => void;
  onChanged: (message: string) => void;
}) {
  const memo = screen.memos.find((item) => item.id === open) ?? null;
  if (open === 'new' && canCreate) {
    return (
      <MemoWizard
        tenantId={tenantId}
        legalEntityId={legalEntityId}
        screen={screen}
        fuels={fuels}
        locations={locations}
        today={today}
        onCancel={() => onOpen(null)}
        onSaved={(id) => {
          onOpen(id);
          onChanged('NOIC memo saved. Download the PDF to send it.');
        }}
      />
    );
  }
  if (memo) {
    return (
      <MemoView
        key={`${memo.id}-${memo.version}`}
        tenantId={tenantId}
        legalEntityId={legalEntityId}
        memo={memo}
        canCancel={canCancel}
        onChanged={onChanged}
      />
    );
  }
  return (
    <div className={styles.page}>
      {canCreate ? (
        <div className={styles.actions}>
          <Button onClick={() => onOpen('new')}>New NOIC memo</Button>
        </div>
      ) : null}
      {screen.memos.length === 0 ? (
        <EmptyState
          title="No NOIC memos yet"
          message="A NOIC memo asks NOIC for fuel against a supplier's release ref."
        />
      ) : (
        <section className={styles.list} aria-label="NOIC memos">
          {screen.memos.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.row}
              onClick={() => onOpen(item.id)}
            >
              <span className={styles.rowMain}>
                <span className={styles.rowEyebrow}>{item.docNumber}</span>
                <span className={styles.rowTitle}>
                  {[...new Set(item.lines.map((line) => line.supplierName))].join(', ')}
                </span>
                <span className={styles.rowMeta}>
                  <span>{friendlyDate(item.memoDate)}</span>
                  <span>{item.lines.map((line) => line.releaseRef).join(', ')}</span>
                </span>
              </span>
              <span className={styles.rowSide}>
                <StatusBadge tone={item.status === 'SAVED' ? 'positive' : 'neutral'}>
                  {item.status === 'SAVED' ? 'Saved' : 'Cancelled'}
                </StatusBadge>
              </span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}

function MemoView({
  tenantId,
  legalEntityId,
  memo,
  canCancel,
  onChanged,
}: {
  tenantId: string;
  legalEntityId: string;
  memo: NoicMemo;
  canCancel: boolean;
  onChanged: (message: string) => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const command = useReleaseNoteCommand(tenantId);
  const href = `/api/release-notes/memo-pdf?${new URLSearchParams({ tenantId, legalEntityId, memoId: memo.id }).toString()}`;

  return (
    <div className={styles.page}>
      <div className={styles.actions}>
        <a className="button button-primary" href={href} download>
          Download PDF
        </a>
        {canCancel && memo.status === 'SAVED' ? (
          <Button variant="secondary" onClick={() => setCancelling(true)}>
            Cancel memo
          </Button>
        ) : null}
      </div>
      <div className={styles.head}>
        <h2 className={styles.sectionTitle}>{memo.docNumber}</h2>
        <StatusBadge tone={memo.status === 'SAVED' ? 'positive' : 'neutral'}>
          {memo.status === 'SAVED' ? 'Saved' : 'Cancelled'}
        </StatusBadge>
      </div>
      {memo.status === 'CANCELLED' ? (
        <p className={styles.waiting} role="status">
          {`Cancelled: ${memo.cancelReason ?? ''}`}
        </p>
      ) : null}
      <Modal
        open={cancelling}
        presentation="page"
        title="Cancel this memo"
        onClose={() => setCancelling(false)}
      >
        <WizardConfirm
          title={`Cancel memo ${memo.docNumber}?`}
          consequence="It stays on record marked as cancelled and is left out of the report. This cannot be undone."
          reason={{
            label: 'Why is it cancelled?',
            value: reason,
            onChange: setReason,
            required: true,
          }}
          confirmLabel="Cancel memo"
          cancelLabel="Keep memo"
          tone="warning"
          busy={command.busy}
          error={command.error}
          onConfirm={() =>
            void command.send(
              {
                commandType: 'CancelNoicMemo',
                tenantId,
                legalEntityId,
                memoId: memo.id,
                expectedVersion: memo.version,
                reason: reason.trim(),
              },
              () => onChanged('NOIC memo cancelled.'),
            )
          }
          onCancel={() => setCancelling(false)}
        />
        {command.stepUp}
      </Modal>
      {memo.lines.map((line, index) => (
        <section key={index} className={styles.lineCard} aria-label={`Row ${index + 1}`}>
          <span className={styles.rowTitle}>{line.supplierName}</span>
          <div className={styles.formGrid3}>
            {(
              [
                ['Date', friendlyDate(line.lineDate)],
                ['Release ref', line.releaseRef],
                ['Fuel type', line.fuelType],
                ['Current balance', `${plainQuantity(line.currentBalanceM3)} M3`],
                ['Quantity requested', `${plainQuantity(line.quantityM3)} M3`],
                ['Location', line.location],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className={styles.rowMain}>
                <span className={styles.rowEyebrow}>{label}</span>
                <span>{value}</span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
