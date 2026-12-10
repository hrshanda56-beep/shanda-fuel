'use client';

import { useState, type FormEvent } from 'react';
import {
  Button,
  Card,
  ErrorState,
  Field,
  NumericInput,
  StatusBadge,
} from '@/design-system/primitives';
import { OTHER_VALUE, SelectWithOther } from '@/design-system/forms';
import { Modal } from '@/design-system/modal';
import { todayInBusinessTime } from '@/modules/expenses/ui/expense-format';
import { OTHER_PAYMENT_PREFIX, PAYMENT_METHODS } from '../contracts';
import { lineGross } from '../domain';
import { amountOverBalanceMessage, receiptAmountError } from '../field-rules';
import { DOC_LABELS, formatAmount, friendlyDate, plainAmount } from '../format';
import type { SalesDocumentCapabilities, SalesDocumentDetail } from '../queries';
import { PrintPanel } from './print-preview';
import styles from './sales-documents.module.css';
import { SendDialog } from './send-dialog';
import { statusView } from './status';
import { useSalesCommand } from './use-sales-command';
import { formatMoney } from '@/design-system/formatters';
import Decimal from 'decimal.js';

type Dialog = 'receipt' | 'void' | 'send' | null;

export function DocumentDetail({
  tenantId,
  legalEntityId,
  doc,
  capabilities,
  onChanged,
  onOpen,
  onEdit,
  today,
}: {
  today: string;
  tenantId: string;
  legalEntityId: string;
  doc: SalesDocumentDetail;
  capabilities: SalesDocumentCapabilities;
  /** Called after a change so the page can reload. */
  onChanged: (message: string, documentId?: string) => void;
  onOpen: (documentId: string) => void;
  onEdit: () => void;
}) {
  const command = useSalesCommand(tenantId);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [amount, setAmount] = useState(plainAmount(doc.balance ?? ''));
  const [method, setMethod] = useState('Cash');
  const [otherMethod, setOtherMethod] = useState('');
  const [otherError, setOtherError] = useState('');
  const [amountError, setAmountError] = useState('');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(todayInBusinessTime());
  const [reason, setReason] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);

  const label = DOC_LABELS[doc.docType].one;
  const view = statusView(doc, today);
  const scope = { tenantId, legalEntityId };
  const pdfHref = `/api/sales-documents/pdf?${new URLSearchParams({
    ...scope,
    documentId: doc.id,
  }).toString()}`;

  const isDraft = doc.status === 'DRAFT';
  const isLive = doc.status === 'ISSUED' || doc.status === 'ACCEPTED';

  function run(
    body: Record<string, unknown>,
    message: string,
    nextId?: (r: Record<string, unknown>) => string | undefined,
  ) {
    void command.send({ ...scope, ...body }, (result) => {
      setDialog(null);
      onChanged(message, nextId?.(result));
    });
  }

  /** The same command as the Make invoice button in the document list. */
  function makeInvoice() {
    run(
      {
        commandType: 'ConvertQuotationToInvoice',
        quotationId: doc.id,
        issueDate: todayInBusinessTime(),
      },
      'An invoice draft was made from this quotation. Check it, then issue it.',
      (result) => String(result.documentId),
    );
  }

  /** What is wrong with the typed amount, or an empty string. */
  function checkAmount(value: string): string {
    const problem = receiptAmountError(value);
    if (problem) return problem;
    const owed = doc.balance ?? doc.total;
    if (new Decimal(value.trim()).gt(new Decimal(owed))) {
      return amountOverBalanceMessage(formatMoney(owed, doc.currency));
    }
    return '';
  }

  function submitReceipt(event: FormEvent) {
    event.preventDefault();
    const problem = checkAmount(amount);
    setAmountError(problem);
    if (problem) {
      document.getElementById('sd-rc-amount')?.focus();
      return;
    }
    if (method === OTHER_VALUE && !otherMethod.trim()) {
      setOtherError('Say how it was paid.');
      return;
    }
    setOtherError('');
    run(
      {
        commandType: 'RecordSalesReceipt',
        invoiceId: doc.id,
        amount,
        paymentMethod:
          method === OTHER_VALUE ? `${OTHER_PAYMENT_PREFIX}${otherMethod.trim()}` : method,
        paymentReference: reference,
        paidOn,
      },
      'Payment recorded and a receipt was made.',
      (result) => String(result.documentId),
    );
  }

  function submitVoid(event: FormEvent) {
    event.preventDefault();
    run(
      {
        commandType: 'VoidSalesDocument',
        documentId: doc.id,
        expectedVersion: doc.version,
        reason,
      },
      `${label} cancelled. The number is kept so there is no gap.`,
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div>
          <h2 style={{ margin: 0 }}>
            {doc.docNumber ?? `${label} (draft)`}{' '}
            <StatusBadge tone={view.tone}>{view.text}</StatusBadge>
          </h2>
          <p className={styles.muted} style={{ margin: 0 }}>
            {doc.recipientName} · {friendlyDate(doc.issueDate)}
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
              onClick={() =>
                run(
                  {
                    commandType: 'IssueSalesDocument',
                    documentId: doc.id,
                    expectedVersion: doc.version,
                  },
                  `${label} issued. It now has its number and can no longer be changed.`,
                )
              }
            >
              Issue {label.toLowerCase()}
            </Button>
          ) : null}
          {doc.docType === 'INVOICE' && doc.status === 'ISSUED' && capabilities.issue ? (
            <Button onClick={() => setDialog('receipt')}>Record a payment</Button>
          ) : null}
          {doc.docType === 'QUOTATION' && isLive && capabilities.create && !doc.madeInvoice ? (
            <Button loading={command.busy} onClick={makeInvoice}>
              Make invoice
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
                {doc.docType === 'QUOTATION' && doc.status === 'ISSUED' && capabilities.issue ? (
                  <Button
                    variant="quiet"
                    loading={command.busy}
                    onClick={() => {
                      setMoreOpen(false);
                      run(
                        {
                          commandType: 'AcceptQuotation',
                          documentId: doc.id,
                          expectedVersion: doc.version,
                        },
                        'Marked as accepted by the customer.',
                      );
                    }}
                  >
                    Mark accepted
                  </Button>
                ) : null}
                {isLive && capabilities.issue ? (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setMoreOpen(false);
                      setDialog('send');
                    }}
                  >
                    Send
                  </Button>
                ) : null}
                {isLive && capabilities.void ? (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setMoreOpen(false);
                      setDialog('void');
                    }}
                  >
                    Cancel {label.toLowerCase()}…
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {command.error && dialog === null ? (
        <ErrorState title="That did not go through" message={command.error} />
      ) : null}

      <div className={styles.detailLayout}>
        <div className={styles.detailMain}>
          {doc.status === 'VOIDED' ? (
            <div className={styles.notice} role="status">
              Cancelled{doc.voidReason ? `: ${doc.voidReason}` : '.'}
            </div>
          ) : null}
          {isDraft ? (
            <div className={styles.notice} role="status">
              This is a draft. It has no number yet, and nothing is final until you issue it.
            </div>
          ) : null}

          {doc.docType === 'INVOICE' && doc.status === 'ISSUED' ? (
            <Card className={styles.card}>
              <div className={styles.totalRow}>
                <span>Paid so far</span>
                <strong>
                  {formatMoney(subtract(doc.total, doc.balance ?? doc.total), doc.currency)}
                </strong>
              </div>
              <div className={styles.totalRow}>
                <span>Still owed</span>
                <strong>{formatMoney(doc.balance ?? doc.total, doc.currency)}</strong>
              </div>
            </Card>
          ) : null}

          <Card className={styles.card}>
            <h3 className={styles.sectionTitle}>Items</h3>
            {doc.docType === 'RECEIPT' ? (
              <p>
                Payment of {formatMoney(doc.total, doc.currency)}
                {doc.paymentMethod ? ` by ${doc.paymentMethod}` : ''}
                {doc.paymentReference ? ` (ref ${doc.paymentReference})` : ''}
                {doc.paidOn ? ` on ${friendlyDate(doc.paidOn)}` : ''}.
                {doc.sourceDocumentId ? (
                  <>
                    {' '}
                    For{' '}
                    <Button variant="quiet" size="sm" onClick={() => onOpen(doc.sourceDocumentId!)}>
                      invoice {doc.sourceDocNumber}
                    </Button>
                  </>
                ) : null}
              </p>
            ) : (
              <>
                <div className={styles.detailTable}>
                  {doc.lines.map((line) => (
                    <div key={line.lineNo} className={styles.detailLine}>
                      <div>
                        <div>{line.description}</div>
                        <div className={`${styles.muted} ${styles.rowMeta}`}>
                          {formatAmount(line.quantity, 3, 0)}
                          {line.unitLabel ? ` ${line.unitLabel}` : ''} ×{' '}
                          {formatAmount(line.unitPrice, 4, 2)}
                        </div>
                      </div>
                      <strong>{formatAmount(lineGross(line.quantity, line.unitPrice))}</strong>
                    </div>
                  ))}
                </div>
                <div className={styles.totals}>
                  {Number(doc.discountTotal) > 0 || Number(doc.taxTotal) > 0 ? (
                    <div className={styles.totalRow}>
                      <span>Subtotal</span>
                      <span>{formatAmount(doc.subtotal)}</span>
                    </div>
                  ) : null}
                  {Number(doc.discountTotal) > 0 ? (
                    <div className={styles.totalRow}>
                      <span>Discount</span>
                      <span>-{formatAmount(doc.discountTotal)}</span>
                    </div>
                  ) : null}
                  {Number(doc.taxTotal) > 0 ? (
                    <div className={styles.totalRow}>
                      <span>{doc.taxLabel}</span>
                      <span>{formatAmount(doc.taxTotal)}</span>
                    </div>
                  ) : null}
                  <div className={`${styles.totalRow} ${styles.totalStrong}`}>
                    <span>Total ({doc.currency})</span>
                    <span>{formatAmount(doc.total)}</span>
                  </div>
                </div>
              </>
            )}
          </Card>

          {doc.receipts.length > 0 ? (
            <Card className={styles.card}>
              <h3 className={styles.sectionTitle}>Payments received</h3>
              <div className={styles.detailTable}>
                {doc.receipts.map((receipt) => (
                  <button
                    key={receipt.id}
                    type="button"
                    className={styles.row}
                    onClick={() => onOpen(receipt.id)}
                  >
                    <span className={styles.rowTitle}>{receipt.docNumber}</span>
                    <span className={styles.rowAmount}>{formatAmount(receipt.total)}</span>
                    <span className={styles.rowMeta}>{friendlyDate(receipt.paidOn)}</span>
                  </button>
                ))}
              </div>
            </Card>
          ) : null}

          {doc.docType === 'QUOTATION' && doc.madeInvoice ? (
            <p className={styles.muted}>
              Invoice:{' '}
              <Button variant="quiet" size="sm" onClick={() => onOpen(doc.madeInvoice!.id)}>
                {doc.madeInvoice.docNumber ?? 'Draft invoice'}
              </Button>
            </p>
          ) : null}

          {doc.sourceDocNumber && doc.docType === 'INVOICE' && doc.sourceDocumentId ? (
            <p className={styles.muted}>
              Made from quotation{' '}
              <Button variant="quiet" size="sm" onClick={() => onOpen(doc.sourceDocumentId!)}>
                {doc.sourceDocNumber}
              </Button>
            </p>
          ) : null}

          {doc.notes || doc.terms ? (
            <Card className={styles.card}>
              {doc.notes ? (
                <>
                  <h3 className={styles.sectionTitle}>Note</h3>
                  <p className={styles.pre}>{doc.notes}</p>
                </>
              ) : null}
              {doc.terms ? (
                <>
                  <h3 className={styles.sectionTitle}>Terms</h3>
                  <p className={styles.pre}>{doc.terms}</p>
                </>
              ) : null}
            </Card>
          ) : null}
        </div>
        <PrintPanel href={pdfHref} label={label.toLowerCase()} />
      </div>

      <SendDialog
        key={`send-${doc.id}`}
        open={dialog === 'send'}
        tenantId={tenantId}
        legalEntityId={legalEntityId}
        doc={doc}
        pdfHref={pdfHref}
        onClose={() => setDialog(null)}
        onSent={(message) => {
          setDialog(null);
          onChanged(message);
        }}
      />

      <Modal
        open={dialog === 'receipt'}
        onClose={() => !command.busy && setDialog(null)}
        title="Record a payment"
        className="dialog-sentence"
        description="This makes a receipt for the customer. It does not change your customer accounts or cash."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)} disabled={command.busy}>
              Cancel
            </Button>
            <Button type="submit" form="sd-receipt-form" loading={command.busy}>
              Make receipt
            </Button>
          </>
        }
      >
        <form id="sd-receipt-form" onSubmit={submitReceipt} className={styles.page}>
          <NumericInput
            id="sd-rc-amount"
            label="Amount received"
            required
            hint={`Still owed: ${formatMoney(doc.balance ?? doc.total, doc.currency)}`}
            value={amount}
            error={amountError || undefined}
            aria-invalid={amountError ? true : undefined}
            onChange={(e) => {
              setAmount(e.target.value);
              if (amountError) setAmountError(checkAmount(e.target.value));
            }}
            onBlur={() => setAmountError(checkAmount(amount))}
          />
          <Field id="sd-rc-method" label="How was it paid?" required>
            <SelectWithOther
              id="sd-rc-method"
              choice={method}
              onChoice={setMethod}
              detail={otherMethod}
              onDetail={setOtherMethod}
              detailLabel="How was it paid?"
              detailError={otherError}
              detailMaxLength={60}
              options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))}
            />
          </Field>
          <Field id="sd-rc-ref" label="Reference" optional>
            <input
              id="sd-rc-ref"
              value={reference}
              maxLength={120}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
          <Field id="sd-rc-date" label="Date received" required>
            <input
              id="sd-rc-date"
              type="date"
              value={paidOn}
              onChange={(e) => setPaidOn(e.target.value)}
            />
          </Field>
          {command.error ? <ErrorState title="Not recorded" message={command.error} /> : null}
        </form>
      </Modal>

      <Modal
        open={dialog === 'void'}
        onClose={() => !command.busy && setDialog(null)}
        title={`Cancel this ${label.toLowerCase()}?`}
        className="dialog-sentence"
        description="It stays on record with its number and is marked cancelled. This cannot be undone."
        role="alertdialog"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)} disabled={command.busy}>
              Keep it
            </Button>
            <Button type="submit" form="sd-void-form" variant="danger" loading={command.busy}>
              Cancel {label.toLowerCase()}
            </Button>
          </>
        }
      >
        <form id="sd-void-form" onSubmit={submitVoid} className={styles.page}>
          <Field id="sd-void-reason" label="Why is it being cancelled?" required>
            <textarea
              id="sd-void-reason"
              rows={3}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          {command.error ? <ErrorState title="Not cancelled" message={command.error} /> : null}
        </form>
      </Modal>
      {command.stepUp}
    </div>
  );
}

/** a - b on 4-decimal strings, exactly. */
function subtract(a: string, b: string): string {
  const scale = (v: string): bigint => {
    const [i = '0', f = ''] = v.split('.');
    return BigInt(i + f.padEnd(4, '0').slice(0, 4));
  };
  const diff = scale(a) - scale(b);
  const digits = (diff < 0n ? -diff : diff).toString().padStart(5, '0');
  return `${diff < 0n ? '-' : ''}${digits.slice(0, -4)}.${digits.slice(-4)}`;
}
