'use client';

import { useState } from 'react';
import { Modal } from '@/design-system/modal';
import { Button, EmptyState } from '@/design-system/primitives';
import { WizardConfirm } from '@/design-system/wizard-kit';
import { friendlyDate } from '../../sales-documents/format';
import { PrintPanel } from '../../sales-documents/ui/print-preview';
import { plainQuantity } from '../memo-refs';
import type { NoicMemo, NoicMemoScreen } from '../memo-queries';
import type { ReleaseNoteFuelOption } from '../queries';
import { litresText, memoReplyState } from '../sord';
import type { NoicSordScreen } from '../sord-queries';
import { MemoList, MemoStateBadge } from './memo-list';
import { MemoWizard } from './memo-wizard';
import { useReleaseNoteCommand } from './use-release-note-command';
import styles from './release-notes.module.css';

export function MemoPanel({
  tenantId,
  legalEntityId,
  screen,
  sords,
  fuels,
  locations,
  today,
  open,
  canCreate,
  canCancel,
  onOpen,
  onOpenSord,
  onRecordReply,
  onChanged,
}: {
  tenantId: string;
  legalEntityId: string;
  screen: NoicMemoScreen;
  sords: NoicSordScreen;
  fuels: ReleaseNoteFuelOption[];
  /** Depot names to choose from. */
  locations: string[];
  today: string;
  /** "new", a memo id, or null for the list. */
  open: string | null;
  canCreate: boolean;
  canCancel: boolean;
  onOpen: (memo: string | null) => void;
  onOpenSord: (sordId: string) => void;
  onRecordReply: (memoLineId: string) => void;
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
        sords={sords}
        canCreate={canCreate}
        canCancel={canCancel}
        onOpenSord={onOpenSord}
        onRecordReply={onRecordReply}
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
        <MemoList memos={screen.memos} sords={sords} onOpen={onOpen} />
      )}
    </div>
  );
}

function MemoView({
  tenantId,
  legalEntityId,
  memo,
  sords,
  canCreate,
  canCancel,
  onOpenSord,
  onRecordReply,
  onChanged,
}: {
  tenantId: string;
  legalEntityId: string;
  memo: NoicMemo;
  sords: NoicSordScreen;
  canCreate: boolean;
  canCancel: boolean;
  onOpenSord: (sordId: string) => void;
  onRecordReply: (memoLineId: string) => void;
  onChanged: (message: string) => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const command = useReleaseNoteCommand(tenantId);
  const replies = sords.sords.filter(
    (sord) => sord.memoId === memo.id && sord.status === 'RECORDED',
  );
  const href = `/api/release-notes/memo-pdf?${new URLSearchParams({ tenantId, legalEntityId, memoId: memo.id }).toString()}`;

  return (
    <div className={styles.page}>
      <div className={styles.actions}>
        <a className="button button-primary" href={href} download>
          Download PDF
        </a>
        {canCancel && memo.status === 'SAVED' && replies.length === 0 ? (
          <Button variant="secondary" onClick={() => setCancelling(true)}>
            Cancel memo
          </Button>
        ) : null}
      </div>
      <div className={styles.head}>
        <h2 className={styles.sectionTitle}>{memo.docNumber}</h2>
        <MemoStateBadge state={memoReplyState(memo, sords)} />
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
      <div className={styles.detailLayout}>
        <div className={styles.detailMain}>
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
              {replies
                .filter((sord) => sord.memoLineId === line.id)
                .map((sord) => (
                  <Button key={sord.id} variant="quiet" onClick={() => onOpenSord(sord.id)}>
                    {`${sord.sordNumber} · ${litresText(sord.litres)} L`}
                  </Button>
                ))}
              {canCreate && sords.waiting.some((item) => item.memoLineId === line.id) ? (
                <div>
                  <Button variant="secondary" onClick={() => onRecordReply(line.id)}>
                    Record NOIC’s reply
                  </Button>
                </div>
              ) : null}
            </section>
          ))}
        </div>
        <PrintPanel href={href} label="NOIC memo" />
      </div>
    </div>
  );
}
