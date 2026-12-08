'use client';

import { useState, type FormEvent } from 'react';
import { Button, Card, ErrorState, Field, StatusBadge } from '@/design-system/primitives';
import { Modal } from '@/design-system/modal';
import { formatAmount, friendlyDate } from '../../sales-documents/format';
import { PrintPanel } from '../../sales-documents/ui/print-preview';
import { useReleaseNoteCommand } from './use-release-note-command';
import { needsSignAuthority } from '../domain';
import type { ReleaseNoteCapabilities, ReleaseNoteDetail } from '../queries';
import styles from './release-notes.module.css';
import { noteStatusView } from './status';

export function NoteDetail({
  tenantId,
  legalEntityId,
  note,
  capabilities,
  onChanged,
  onEdit,
}: {
  tenantId: string;
  legalEntityId: string;
  note: ReleaseNoteDetail;
  capabilities: ReleaseNoteCapabilities;
  onChanged: (message: string) => void;
  onEdit: () => void;
}) {
  const command = useReleaseNoteCommand(tenantId);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const view = noteStatusView(note.status);
  const scope = { tenantId, legalEntityId };
  const pdfHref = `/api/release-notes/pdf?${new URLSearchParams({ ...scope, documentId: note.id }).toString()}`;
  const isDraft = note.status === 'DRAFT';
  const wantsSign = needsSignAuthority({
    signMode: note.signMode,
    signatoryId: note.signatoryId,
    applyStamp: note.applyStamp,
  });
  const cannotIssue = isDraft && wantsSign && !capabilities.sign;
  const missingSOrd = isDraft ? note.lines.filter((line) => !line.sOrdNumber.trim()).length : 0;

  function run(body: Record<string, unknown>, message: string) {
    void command.send({ ...scope, ...body }, () => {
      setVoiding(false);
      onChanged(message);
    });
  }

  const blockers = note.issueBlockers ?? [];
  const approvals = note.signatureApprovals;
  const approvedBySlot = [approvals?.first, approvals?.second, approvals?.third, approvals?.fourth];
  const myApproved = (note.mySignerSlots ?? []).every((slot) => approvedBySlot[slot - 1]);
  const mayApprove =
    isDraft &&
    note.signMode === 'STORED' &&
    capabilities.sign &&
    (note.mySignerSlots?.length ?? 0) > 0;

  function submitVoid(event: FormEvent) {
    event.preventDefault();
    run(
      {
        commandType: 'VoidReleaseNote',
        documentId: note.id,
        expectedVersion: note.version,
        reason,
      },
      'Release note cancelled. The number is kept so there is no gap.',
    );
  }

  const signingText = (() => {
    if (note.status === 'ISSUED' || note.status === 'VOIDED') {
      const signers = [
        note.authority?.signatory,
        note.authority?.signatory2,
        note.authority?.signatory3,
        note.authority?.signatory4,
      ].filter((value): value is NonNullable<typeof value> => Boolean(value));
      const parts = [
        signers.length
          ? `Signed by ${signers
              .map((signer) => `${signer.name}${signer.title ? ` (${signer.title})` : ''}`)
              .join(', ')} with a stored signature`
          : 'To be signed by hand',
        note.authority?.stamp ? 'company stamp applied' : '',
      ].filter(Boolean);
      return parts.join(', ');
    }
    const parts = [
      note.signMode === 'STORED'
        ? `Stored signature of ${[
            note.signatoryName ?? 'the chosen person',
            note.signatory2Name,
            note.signatory3Name,
            note.signatory4Name,
          ]
            .filter(Boolean)
            .join(', ')}`
        : 'Sign by hand',
      note.applyStamp ? 'company stamp' : '',
    ].filter(Boolean);
    return `${parts.join(' and ')} (added when issued)`;
  })();

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div>
          <h2 style={{ margin: 0 }}>
            {note.docNumber ?? 'Release note (draft)'}{' '}
            <StatusBadge tone={view.tone}>{view.text}</StatusBadge>
          </h2>
          <p className={styles.muted} style={{ margin: 0 }}>
            {note.depotName} · {friendlyDate(note.issueDate)}
          </p>
        </div>
        <div className={styles.actions}>
          {isDraft && capabilities.create ? (
            <Button variant="secondary" onClick={onEdit}>
              Edit
            </Button>
          ) : null}
          {isDraft && capabilities.issue ? (
            <Button
              loading={command.busy}
              disabled={cannotIssue || missingSOrd > 0}
              onClick={() =>
                run(
                  {
                    commandType: 'IssueReleaseNote',
                    documentId: note.id,
                    expectedVersion: note.version,
                  },
                  'Release note issued. It now has its number and can no longer be changed.',
                )
              }
            >
              {wantsSign ? 'Issue and sign' : 'Issue release note'}
            </Button>
          ) : null}
          <div className={styles.more}>
            <Button
              variant="secondary"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((open) => !open)}
            >
              More ▾
            </Button>
            {moreOpen ? (
              <div className={styles.moreMenu}>
                <a
                  className="button button-quiet"
                  href={pdfHref}
                  download
                  onClick={() => setMoreOpen(false)}
                >
                  Download PDF
                </a>
                {note.status === 'ISSUED' && capabilities.void ? (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setMoreOpen(false);
                      setVoiding(true);
                    }}
                  >
                    Cancel release note…
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {command.error && !voiding ? (
        <ErrorState title="That did not go through" message={command.error} />
      ) : null}

      <div className={styles.detailLayout}>
        <div className={styles.detailMain}>
          {note.status === 'VOIDED' ? (
            <div className={styles.notice} role="status">
              Cancelled{note.voidReason ? `: ${note.voidReason}` : '.'}
            </div>
          ) : null}
          {isDraft ? (
            <div className={styles.notice} role="status">
              This is a draft. It has no number yet, and nothing is final until you issue it.
            </div>
          ) : null}
          {isDraft && note.signMode === 'STORED' ? (
            <div className={styles.notice} role="status">
              {blockers.length
                ? `Not ready to issue yet: ${blockers.join('. ')}.`
                : 'The signatures are ready. This note can be issued.'}
              {mayApprove ? (
                <>
                  {' '}
                  <Button
                    size="sm"
                    variant={myApproved ? 'quiet' : 'primary'}
                    loading={command.busy}
                    onClick={() =>
                      run(
                        {
                          commandType: 'ApproveReleaseNoteSignature',
                          documentId: note.id,
                          approve: !myApproved,
                        },
                        myApproved
                          ? 'Your approval was withdrawn.'
                          : 'You approved your signature.',
                      )
                    }
                  >
                    {myApproved ? 'Withdraw my approval' : 'Approve my signature'}
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
          {missingSOrd > 0 ? (
            <div className={styles.notice} role="status">
              {missingSOrd === 1
                ? 'One product has no S-ORD number yet.'
                : `${missingSOrd} products have no S-ORD number yet.`}{' '}
              Edit the draft and add {missingSOrd === 1 ? 'it' : 'them'} before you issue this note.
            </div>
          ) : null}
          {cannotIssue ? (
            <div className={styles.notice} role="status">
              This note uses a stored signature or the company stamp. The owner or an administrator
              has to issue it.
            </div>
          ) : null}

          <Card className={styles.card}>
            <h3 className={styles.sectionTitle}>Fuel</h3>
            <div>
              {note.lines.map((line) => (
                <div key={line.lineNo} className={styles.detailLine}>
                  <div>
                    <div>{line.description}</div>
                    <div className={`${styles.muted} ${styles.rowMeta}`}>
                      {line.sOrdNumber.trim() ? `S-ORD ${line.sOrdNumber}` : 'S-ORD not added yet'}
                    </div>
                  </div>
                  <strong>
                    {formatAmount(line.quantity, 3, 0)} {line.unitLabel}
                  </strong>
                </div>
              ))}
            </div>
            <div className={styles.totalRow}>
              <span>Total</span>
              <span>{formatAmount(note.totalQuantity, 3, 0)}</span>
            </div>
          </Card>

          <Card className={styles.card}>
            <h3 className={styles.sectionTitle}>Release</h3>
            <dl className={styles.facts}>
              <div>
                <dt>Released to</dt>
                <dd>{note.depotName}</dd>
              </div>
              <div>
                <dt>Attention</dt>
                <dd>{note.depotAttention ?? '-'}</dd>
              </div>
              <div>
                <dt>Letterhead</dt>
                <dd>{note.showLetterhead ? 'Printed' : 'Left off'}</dd>
              </div>
              <div>
                <dt>Release order number</dt>
                <dd>{note.releaseOrderRef ?? '-'}</dd>
              </div>
              <div>
                <dt>Valid until</dt>
                <dd>{note.validUntil ? friendlyDate(note.validUntil) : '-'}</dd>
              </div>
            </dl>
          </Card>

          <Card className={styles.card}>
            <h3 className={styles.sectionTitle}>Truck and driver</h3>
            <dl className={styles.facts}>
              <div>
                <dt>Truck</dt>
                <dd>{note.truckReg}</dd>
              </div>
              <div>
                <dt>Trailer</dt>
                <dd>{note.trailerReg ?? '-'}</dd>
              </div>
              <div>
                <dt>Transporter</dt>
                <dd>{note.transporterName ?? '-'}</dd>
              </div>
              <div>
                <dt>Driver</dt>
                <dd>{note.driverName}</dd>
              </div>
              <div>
                <dt>Driver ID number</dt>
                <dd>{note.driverIdNumber ?? '-'}</dd>
              </div>
              <div>
                <dt>Driver phone</dt>
                <dd>{note.driverPhone ?? '-'}</dd>
              </div>
            </dl>
          </Card>

          <Card className={styles.card}>
            <h3 className={styles.sectionTitle}>Signature and stamp</h3>
            <p style={{ margin: 0 }}>{signingText}.</p>
          </Card>

          {note.notes ? (
            <Card className={styles.card}>
              <h3 className={styles.sectionTitle}>Notes</h3>
              <p className={styles.pre}>{note.notes}</p>
            </Card>
          ) : null}
        </div>
        <PrintPanel href={pdfHref} label="release note" />
      </div>

      <Modal
        open={voiding}
        onClose={() => setVoiding(false)}
        title="Cancel this release note?"
        description="It keeps its number, is marked cancelled, and cannot be used again. Issue a new one if the fuel still needs releasing."
        footer={
          <>
            <Button variant="quiet" onClick={() => setVoiding(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={command.busy}
              disabled={!reason.trim()}
              onClick={() => submitVoid({ preventDefault() {} } as FormEvent)}
            >
              Cancel release note
            </Button>
          </>
        }
      >
        <form onSubmit={submitVoid} noValidate>
          <Field id="rn-void" label="Why is it being cancelled?" required>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
            />
          </Field>
          {command.error ? (
            <ErrorState title="That did not go through" message={command.error} />
          ) : null}
        </form>
      </Modal>
      {command.stepUp}
    </div>
  );
}
