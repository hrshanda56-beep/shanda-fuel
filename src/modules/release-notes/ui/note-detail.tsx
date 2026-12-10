'use client';

import { Fragment, useState, type FormEvent } from 'react';
import { Button, ErrorState, Field, FieldError, StatusBadge } from '@/design-system/primitives';
import { ShellBack } from '@/design-system/shell-back';
import { Modal } from '@/design-system/modal';
import { todayInBusinessTime } from '@/modules/expenses/ui/expense-format';
import { formatAmount, friendlyDate } from '../../sales-documents/format';
import { PrintPanel } from '../../sales-documents/ui/print-preview';
import { ReviewLine, ReviewSection } from './note-review-parts';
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
  onRemoved,
  onEdit,
  onBack,
}: {
  tenantId: string;
  legalEntityId: string;
  note: ReleaseNoteDetail;
  capabilities: ReleaseNoteCapabilities;
  onChanged: (message: string) => void;
  /** The draft is gone, so there is nothing left to show here: go back to the list. */
  onRemoved: (message: string) => void;
  onEdit: () => void;
  /** Back to the list of release notes. */
  onBack: () => void;
}) {
  const command = useReleaseNoteCommand(tenantId);
  const [voiding, setVoiding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [dateChoice, setDateChoice] = useState<'WRITTEN' | 'TODAY' | 'OTHER'>('WRITTEN');
  const [otherDate, setOtherDate] = useState('');
  const [reason, setReason] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  const toggleGroup = (name: string) =>
    setOpenGroups((open) =>
      open.includes(name) ? open.filter((x) => x !== name) : [...open, name],
    );
  const view = noteStatusView(note.status);
  const scope = { tenantId, legalEntityId };
  const pdfHref = `/api/release-notes/pdf?${new URLSearchParams({ ...scope, documentId: note.id }).toString()}`;
  const isDraft = note.status === 'DRAFT';
  const wantsSign = needsSignAuthority({
    signMode: note.signMode,
    signatoryId: note.signatoryId,
    applyStamp: note.applyStamp,
  });
  const missingSOrd = isDraft ? note.missingSOrd : [];
  const cannotIssue = isDraft && ((wantsSign && !capabilities.sign) || missingSOrd.length > 0);
  const cannotSign = isDraft && wantsSign && !capabilities.sign;

  function run(body: Record<string, unknown>, message: string, gone = false) {
    void command.send({ ...scope, ...body }, () => {
      setVoiding(false);
      setRemoving(false);
      setIssuing(false);
      (gone ? onRemoved : onChanged)(message);
    });
  }

  const blockers = note.issueBlockers ?? [];
  // "A must approve their signature first. B must approve ..." reads better as one short line.
  const approvalNames = blockers.map(
    (b) => /^(.+) must approve their signature first$/.exec(b)?.[1],
  );
  const blockerText = approvalNames.every(Boolean)
    ? `Waiting for approval from ${approvalNames.join(', ')}.`
    : `Not ready to issue: ${blockers.join('. ')}.`;
  const approvals = note.signatureApprovals;
  const approvedBySlot = [approvals?.first, approvals?.second, approvals?.third, approvals?.fourth];
  const myApproved = (note.mySignerSlots ?? []).every((slot) => approvedBySlot[slot - 1]);
  const mayApprove =
    isDraft &&
    note.signMode === 'STORED' &&
    capabilities.sign &&
    !capabilities.manageAuthority &&
    (note.mySignerSlots?.length ?? 0) > 0;

  const today = todayInBusinessTime();
  const chosenDate =
    dateChoice === 'WRITTEN' ? note.issueDate : dateChoice === 'TODAY' ? today : otherDate;
  const chosenDateProblem = !chosenDate
    ? 'Choose the date.'
    : note.validUntil && note.validUntil < chosenDate
      ? 'That date is after the "valid until" date. Edit the draft to change it first.'
      : null;

  function submitIssue() {
    if (chosenDateProblem) return;
    run(
      {
        commandType: 'IssueReleaseNote',
        documentId: note.id,
        expectedVersion: note.version,
        issueDate: chosenDate,
      },
      'Release note issued. It now has its number and can no longer be changed.',
    );
  }

  function submitRemove() {
    run(
      {
        commandType: 'DiscardReleaseNoteDraft',
        documentId: note.id,
        expectedVersion: note.version,
      },
      'The draft was removed.',
      true,
    );
  }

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

  // Only what was filled in: blank answers are left out instead of shown as dashes.
  const deliveryRows = [
    { label: 'Order number', value: note.releaseOrderRef },
    { label: 'Attention', value: note.depotAttention },
    { label: 'Valid until', value: note.validUntil ? friendlyDate(note.validUntil) : null },
  ].filter((row): row is { label: string; value: string } => Boolean(row.value));

  const storedSigning =
    note.status === 'ISSUED' || note.status === 'VOIDED'
      ? Boolean(note.authority?.signatory)
      : note.signMode === 'STORED';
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
          <ShellBack label="All release notes" onClick={onBack} />
          <h2 style={{ margin: 0 }}>
            {note.docNumber ?? 'Release note'}{' '}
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
              disabled={cannotIssue}
              onClick={() => {
                setDateChoice('WRITTEN');
                setOtherDate(note.issueDate);
                setIssuing(true);
              }}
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
                {isDraft && capabilities.create ? (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setMoreOpen(false);
                      setRemoving(true);
                    }}
                  >
                    Remove draft…
                  </Button>
                ) : null}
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

      {command.error && !voiding && !removing && !issuing ? (
        <ErrorState title="That did not go through" message={command.error} />
      ) : null}

      <div className={styles.detailLayout}>
        <div className={styles.detailMain}>
          {note.status === 'VOIDED' ? (
            <div className={styles.notice} role="status">
              Cancelled{note.voidReason ? `: ${note.voidReason}` : '.'}
            </div>
          ) : null}
          {isDraft && note.signMode === 'STORED' ? (
            <div className={styles.notice} role="status">
              {blockers.length ? blockerText : 'Signatures approved. Ready to issue.'}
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
          {missingSOrd.length > 0 ? (
            <div className={styles.notice} role="status">
              S-ORD number missing for {missingSOrd.join(', ')}.{' '}
              {capabilities.create ? (
                <Button size="sm" variant="primary" onClick={onEdit}>
                  Add S-ORD numbers
                </Button>
              ) : null}
            </div>
          ) : null}
          {cannotSign ? (
            <div className={styles.notice} role="status">
              The owner or an administrator has to issue this one.
            </div>
          ) : null}

          <div className={styles.reviewCard}>
            {deliveryRows.length ? (
              <ReviewSection
                title="Delivery"
                peek={deliveryRows[0]?.value}
                open={openGroups.includes('Delivery')}
                onToggle={() => toggleGroup('Delivery')}
              >
                {deliveryRows.map((row) => (
                  <ReviewLine key={row.label} label={row.label}>
                    {row.value}
                  </ReviewLine>
                ))}
              </ReviewSection>
            ) : null}
            <ReviewSection
              title="Transport"
              peek={`${note.truckReg} · ${note.driverName}`}
              open={openGroups.includes('Transport')}
              onToggle={() => toggleGroup('Transport')}
            >
              <ReviewLine label="Truck">
                {note.truckReg}
                {note.trailerReg ? ` + ${note.trailerReg}` : ''}
              </ReviewLine>
              <ReviewLine label="Driver">{note.driverName}</ReviewLine>
              {note.transporterName ? (
                <ReviewLine label="Transporter">{note.transporterName}</ReviewLine>
              ) : null}
              {note.driverIdNumber ? (
                <ReviewLine label="Driver ID">{note.driverIdNumber}</ReviewLine>
              ) : null}
              {note.driverPhone ? (
                <ReviewLine label="Driver phone">{note.driverPhone}</ReviewLine>
              ) : null}
            </ReviewSection>
            <ReviewSection
              title="Fuel"
              peek={
                note.lines.length === 1
                  ? `${note.lines[0]?.description} · ${formatAmount(note.lines[0]?.quantity ?? '0', 3, 0)} ${note.lines[0]?.unitLabel}`
                  : `${note.lines.length} products`
              }
              open={openGroups.includes('Fuel')}
              onToggle={() => toggleGroup('Fuel')}
            >
              {note.lines.map((line) => (
                <Fragment key={line.lineNo}>
                  <ReviewLine label={note.lines.length > 1 ? `Product ${line.lineNo}` : 'Product'}>
                    {line.description} · {formatAmount(line.quantity, 3, 0)} {line.unitLabel}
                  </ReviewLine>
                  <ReviewLine label="S-ORD number">
                    {line.sOrdNumber.trim() || <em>To be added</em>}
                  </ReviewLine>
                </Fragment>
              ))}
              {note.lines.length > 1 ? (
                <ReviewLine label="Total">{formatAmount(note.totalQuantity, 3, 0)}</ReviewLine>
              ) : null}
            </ReviewSection>
            <ReviewSection
              title="Signing and print"
              peek={storedSigning ? 'Stored signature' : 'By hand'}
              open={openGroups.includes('Signing and print')}
              onToggle={() => toggleGroup('Signing and print')}
            >
              <ReviewLine label="Signature">{signingText}</ReviewLine>
              {note.showLetterhead ? null : <ReviewLine label="Letterhead">Off</ReviewLine>}
              {note.notes ? <ReviewLine label="Notes">{note.notes}</ReviewLine> : null}
            </ReviewSection>
          </div>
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
      <Modal
        open={issuing}
        onClose={() => setIssuing(false)}
        title="Issue this release note?"
        description="It gets its number now and can no longer be changed. Choose the date it should carry."
        footer={
          <>
            <Button variant="quiet" onClick={() => setIssuing(false)}>
              Not yet
            </Button>
            <Button
              loading={command.busy}
              disabled={Boolean(chosenDateProblem)}
              onClick={submitIssue}
            >
              {wantsSign ? 'Issue and sign' : 'Issue release note'}
            </Button>
          </>
        }
      >
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 10 }}>
          <legend style={{ padding: 0, marginBottom: 8, fontWeight: 600 }}>Date on the note</legend>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="radio"
              name="rn-issue-date"
              checked={dateChoice === 'WRITTEN'}
              onChange={() => setDateChoice('WRITTEN')}
            />
            The date it was written ({friendlyDate(note.issueDate)})
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="radio"
              name="rn-issue-date"
              checked={dateChoice === 'TODAY'}
              onChange={() => setDateChoice('TODAY')}
            />
            Today ({friendlyDate(today)})
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="radio"
              name="rn-issue-date"
              checked={dateChoice === 'OTHER'}
              onChange={() => setDateChoice('OTHER')}
            />
            Another date
          </label>
          {dateChoice === 'OTHER' ? (
            <Field id="rn-issue-other" label="Date" required>
              <input
                id="rn-issue-other"
                type="date"
                value={otherDate}
                onChange={(e) => setOtherDate(e.target.value)}
              />
            </Field>
          ) : null}
        </fieldset>
        <p className={styles.muted} style={{ marginBottom: 0 }}>
          The number takes its year from this date.
        </p>
        <FieldError id="rn-issue-date-error" error={chosenDateProblem ?? undefined} />
        {command.error && issuing ? (
          <ErrorState title="That did not go through" message={command.error} />
        ) : null}
      </Modal>

      <Modal
        open={removing}
        onClose={() => setRemoving(false)}
        title="Remove this draft?"
        description="It disappears from the list and cannot be brought back. It never had a number, so no number is lost. Issued release notes are not affected."
        footer={
          <>
            <Button variant="quiet" onClick={() => setRemoving(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={command.busy} onClick={submitRemove}>
              Remove draft
            </Button>
          </>
        }
      >
        {command.error && removing ? (
          <ErrorState title="That did not go through" message={command.error} />
        ) : null}
      </Modal>
      {command.stepUp}
    </div>
  );
}
