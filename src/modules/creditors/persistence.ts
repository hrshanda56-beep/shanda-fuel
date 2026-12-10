import 'server-only';

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AppError } from '../../platform/errors';
import { ExactDecimal, money } from '../../platform/domain/primitives';
import { ownerMayApproveOwnAtLegalEntity } from '../../platform/security/separation-of-duties';
import {
  assertSupplierDocumentTransition,
  assertSupplierPaymentTransition,
  validatePaymentAllocations,
  validateSupplierDocument,
  validateSupplierPayment,
  type SupplierDocumentType,
} from './domain';
import type { SupplierCommandContext, SupplierTransaction } from './application';
import { resolveCreditTerms } from './credit-terms';
import {
  DUPLICATE_SUPPLIER_NAME_MESSAGE,
  duplicateSupplierCodeMessage,
  findDuplicateSupplierCode,
  findDuplicateSupplierName,
  plainSupplierText,
} from './supplier-duplicates';
import { assertHeaderMatchesLines, type InvoiceLineInput } from './purchasing-policy';
import {
  assertDeliveryUsable,
  evaluateDocumentVariance,
  findCoverageConflict,
  loadPurchasingPolicy,
  lockDeliveries,
  prepareSubmission,
  uniqueViolationOf,
  type DeliveryLinkInput,
  type PostedRef,
} from './purchasing-persistence';

type DocumentRow = {
  id: string;
  tenant_id: string;
  legal_entity_id: string;
  supplier_id: string;
  document_type: SupplierDocumentType;
  reference_number: string;
  document_date: string;
  due_date: string | null;
  currency: string;
  amount: string;
  state: string;
  version: number | string;
  submitted_by: string | null;
};

type PaymentRow = {
  id: string;
  tenant_id: string;
  legal_entity_id: string;
  supplier_id: string;
  payment_date: string;
  payment_reference: string;
  currency: string;
  amount: string;
  state: string;
  version: number | string;
};

function decimal(value: string): ExactDecimal {
  return new ExactDecimal(value);
}

/** The state a supplier document is in before a command changes it, for the audit record. */
export async function readSupplierDocumentBeforeChange(
  transaction: SupplierTransaction,
  tenantId: string,
  documentId: string,
): Promise<{ state: string } | undefined> {
  const rows = await transaction.execute<{ state: string }>(sql`
    select state from app.supplier_documents where tenant_id = ${tenantId} and id = ${documentId}
  `);
  return rows[0] ? { state: rows[0].state } : undefined;
}

/** A supplier's credit limit before it is changed, for the audit record. */
export async function readSupplierCreditLimitBeforeChange(
  transaction: SupplierTransaction,
  tenantId: string,
  supplierId: string,
): Promise<{ creditLimit: string | null } | undefined> {
  const rows = await transaction.execute<{ credit_limit: string | null }>(sql`
    select credit_limit::text as credit_limit from app.suppliers
    where tenant_id = ${tenantId} and id = ${supplierId}
  `);
  return rows[0] ? { creditLimit: rows[0].credit_limit } : undefined;
}

async function assertSupplierAndEntity(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  supplierId: string,
): Promise<void> {
  const rows = await transaction.execute<{ id: string }>(sql`
    select s.id
    from app.suppliers s
    where s.tenant_id = ${context.tenantId}
      and s.id = ${supplierId}
      and s.status = 'ACTIVE'
    limit 1
  `);
  if (!rows[0]) throw new AppError('NOT_FOUND', 'That supplier is no longer available');
}

function assertSupplierDoesSomething(providesFuel: boolean, providesTransport: boolean) {
  if (!providesFuel && !providesTransport) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Choose what this company does for you: supplies fuel, carries it, or both.',
    );
  }
}

/**
 * A second supplier with the same name or code in the same business is refused. Both are compared
 * ignoring case, leading and trailing spaces and repeated spaces. `ignoreSupplierId` leaves out the
 * supplier being edited. Done here, in application code: no database constraint is involved.
 */
export async function assertSupplierNameAndCodeFree(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  legalName: string,
  code: string,
  ignoreSupplierId?: string,
) {
  const rows = await transaction.execute<{ id: string; code: string; legal_name: string }>(sql`
    select id, code, legal_name from app.suppliers
    where tenant_id = ${context.tenantId}
      and (${ignoreSupplierId ?? null}::uuid is null or id <> ${ignoreSupplierId ?? null}::uuid)
      and (
        lower(regexp_replace(btrim(legal_name), '\s+', ' ', 'g')) = ${plainSupplierText(legalName)}
        or lower(regexp_replace(btrim(code), '\s+', ' ', 'g')) = ${plainSupplierText(code)}
      )
  `);
  const existing = rows.map((row) => ({
    supplierId: row.id,
    name: row.legal_name,
    code: row.code,
  }));
  if (findDuplicateSupplierName(legalName, existing, ignoreSupplierId)) {
    throw new AppError('CONFLICT', DUPLICATE_SUPPLIER_NAME_MESSAGE);
  }
  const sameCode = findDuplicateSupplierCode(code, existing, ignoreSupplierId);
  if (sameCode) throw new AppError('CONFLICT', duplicateSupplierCodeMessage(sameCode.name));
}

export async function createSupplierInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: {
    code: string;
    legalName: string;
    registrationReference?: string | undefined;
    contactName?: string | null | undefined;
    contactPhone?: string | null | undefined;
    contactEmail?: string | null | undefined;
    defaultCreditDays?: number | null | undefined;
    creditLimit?: string | null | undefined;
    providesFuel?: boolean | undefined;
    providesTransport?: boolean | undefined;
  },
) {
  if (!input.code.trim() || !input.legalName.trim()) {
    throw new AppError('VALIDATION_FAILED', 'Supplier code and legal name are required');
  }
  const providesFuel = input.providesFuel ?? true;
  const providesTransport = input.providesTransport ?? false;
  assertSupplierDoesSomething(providesFuel, providesTransport);
  await assertSupplierNameAndCodeFree(transaction, context, input.legalName, input.code);
  const id = randomUUID();
  await transaction.execute(sql`
    insert into app.suppliers (
      id, tenant_id, code, legal_name, registration_reference, status,
      contact_name, contact_phone, contact_email, default_credit_days, credit_limit,
      provides_fuel, provides_transport, created_by, updated_by
    ) values (
      ${id}, ${context.tenantId}, ${input.code.trim()}, ${input.legalName.trim()},
      ${input.registrationReference?.trim() || null}, 'ACTIVE',
      ${input.contactName?.trim() || null}, ${input.contactPhone?.trim() || null},
      ${input.contactEmail?.trim() || null}, ${input.defaultCreditDays ?? null},
      ${input.creditLimit ?? null}, ${providesFuel}, ${providesTransport},
      ${context.authority.membership.membershipId}, ${context.authority.membership.membershipId}
    )
  `);
  return { supplierId: id, code: input.code.trim(), legalName: input.legalName.trim() };
}

/** Changes who to contact and the usual credit period. A field left out stays as it was; null clears it. */
export async function updateSupplierDetailsInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: {
    supplierId: string;
    expectedVersion: number;
    contactName?: string | null | undefined;
    contactPhone?: string | null | undefined;
    contactEmail?: string | null | undefined;
    defaultCreditDays?: number | null | undefined;
    providesFuel?: boolean | undefined;
    providesTransport?: boolean | undefined;
  },
) {
  if (input.providesFuel !== undefined || input.providesTransport !== undefined) {
    const current = await transaction.execute<{
      provides_fuel: boolean;
      provides_transport: boolean;
    }>(sql`
      select provides_fuel, provides_transport from app.suppliers
      where tenant_id = ${context.tenantId} and id = ${input.supplierId}
    `);
    if (current[0]) {
      assertSupplierDoesSomething(
        input.providesFuel ?? current[0].provides_fuel,
        input.providesTransport ?? current[0].provides_transport,
      );
    }
  }
  const pick = <T>(value: T | undefined, column: ReturnType<typeof sql.raw>) =>
    value === undefined ? sql`${column}` : sql`${value}`;
  const text = (value: string | null | undefined) =>
    value === undefined ? undefined : value?.trim() || null;
  const updated = await transaction.execute<{ version: number | string }>(sql`
    update app.suppliers
    set contact_name = ${pick(text(input.contactName), sql.raw('contact_name'))},
        contact_phone = ${pick(text(input.contactPhone), sql.raw('contact_phone'))},
        contact_email = ${pick(text(input.contactEmail), sql.raw('contact_email'))},
        default_credit_days = ${pick(input.defaultCreditDays, sql.raw('default_credit_days'))},
        provides_fuel = ${pick(input.providesFuel, sql.raw('provides_fuel'))},
        provides_transport = ${pick(input.providesTransport, sql.raw('provides_transport'))},
        version = version + 1,
        updated_by = ${context.authority.membership.membershipId},
        updated_at = now()
    where tenant_id = ${context.tenantId}
      and id = ${input.supplierId}
      and version = ${input.expectedVersion}
    returning version
  `);
  if (!updated[0]) {
    const exists = await transaction.execute<{ id: string }>(sql`
      select id from app.suppliers where tenant_id = ${context.tenantId} and id = ${input.supplierId}
    `);
    if (!exists[0]) throw new AppError('NOT_FOUND', 'That supplier was not found');
    throw new AppError('CONFLICT', 'Someone else changed this supplier. Refresh and try again.');
  }
  return { supplierId: input.supplierId, version: Number(updated[0].version) };
}

/** Sets or clears the most this business wants to owe one supplier. It never blocks a purchase. */
export async function setSupplierCreditLimitInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: { supplierId: string; expectedVersion: number; creditLimit: string | null },
) {
  const updated = await transaction.execute<{ version: number | string }>(sql`
    update app.suppliers
    set credit_limit = ${input.creditLimit},
        version = version + 1,
        updated_by = ${context.authority.membership.membershipId},
        updated_at = now()
    where tenant_id = ${context.tenantId}
      and id = ${input.supplierId}
      and version = ${input.expectedVersion}
    returning version
  `);
  if (!updated[0]) {
    const exists = await transaction.execute<{ id: string }>(sql`
      select id from app.suppliers where tenant_id = ${context.tenantId} and id = ${input.supplierId}
    `);
    if (!exists[0]) throw new AppError('NOT_FOUND', 'That supplier was not found');
    throw new AppError('CONFLICT', 'Someone else changed this supplier. Refresh and try again.');
  }
  return {
    supplierId: input.supplierId,
    creditLimit: input.creditLimit,
    version: Number(updated[0].version),
  };
}

export async function submitSupplierDocumentInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: {
    supplierId: string;
    documentType: SupplierDocumentType;
    referenceNumber: string;
    documentDate: string;
    stationId?: string | undefined;
    dueDate?: string | undefined;
    paymentTerms?: 'CASH' | 'CREDIT' | undefined;
    creditPeriodDays?: number | undefined;
    amount: string;
    netAmount?: string | undefined;
    vatAmount?: string | undefined;
    lines?: readonly InvoiceLineInput[] | undefined;
    deliveryReferences?: readonly DeliveryLinkInput[] | undefined;
  },
) {
  await assertSupplierAndEntity(transaction, context, input.supplierId);
  if (input.stationId) {
    const station = await transaction.execute<{ id: string }>(sql`
      select id from app.stations
      where tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}
        and id = ${input.stationId}
    `);
    if (!station[0]) {
      throw new AppError('VALIDATION_FAILED', 'That station does not belong to this company.');
    }
  }
  const terms = resolveCreditTerms({
    documentType: input.documentType,
    documentDate: input.documentDate,
    paymentTerms: input.paymentTerms,
    creditPeriodDays: input.creditPeriodDays,
    dueDate: input.dueDate,
  });
  const validated = validateSupplierDocument({
    tenantId: context.tenantId,
    legalEntityId: context.legalEntityId,
    supplierId: input.supplierId,
    documentType: input.documentType,
    referenceNumber: input.referenceNumber,
    documentDate: input.documentDate,
    ...(terms.dueDate === undefined ? {} : { dueDate: terms.dueDate }),
    currency: 'USD',
    amount: input.amount,
    deliveryReferences: (input.deliveryReferences ?? []).map((reference) => ({
      tenantId: context.tenantId,
      stationId: reference.stationId,
      deliveryId: reference.deliveryId,
      ...(reference.allocationId === undefined ? {} : { allocationId: reference.allocationId }),
    })),
  });
  if ((input.lines ?? []).length === 0 && (input.netAmount || input.vatAmount)) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Net and VAT amounts can only be checked against invoice lines. Add the lines or remove the net and VAT amounts.',
    );
  }
  const prepared = await prepareSubmission(transaction, context, input, (totals) =>
    assertHeaderMatchesLines(
      { amount: input.amount, netAmount: input.netAmount, vatAmount: input.vatAmount },
      totals,
    ),
  );
  // Reference duplicate control skips reversed (migration 0038) and returned (0074) documents,
  // so a corrected invoice can reuse the reference of one that was sent back.
  const existing = await transaction.execute<{ id: string }>(sql`
    select id from app.supplier_documents
    where tenant_id = ${context.tenantId} and supplier_id = ${input.supplierId}
      and reference_number = ${validated.referenceNumber}
      and state not in ('REVERSED', 'RETURNED')
    limit 1
  `);
  if (existing[0]) {
    throw new AppError(
      'CONFLICT',
      `This supplier already has a document with reference ${validated.referenceNumber}. Use a different reference, or return or reverse the earlier document first if it was entered wrongly.`,
    );
  }
  const id = randomUUID();
  const actor = context.authority.membership.membershipId;
  await transaction.execute(sql`
    insert into app.supplier_documents (
      id, tenant_id, legal_entity_id, supplier_id, document_type,
      reference_number, document_date, due_date, currency, amount,
      net_amount, vat_amount, vat_mode, payment_terms, credit_period_days,
      state, version, created_by, submitted_by, submitted_at, station_id
    ) values (
      ${id}, ${context.tenantId}, ${context.legalEntityId}, ${input.supplierId},
      ${validated.documentType}, ${validated.referenceNumber}, ${validated.documentDate},
      ${validated.dueDate ?? null}, 'USD', ${validated.amount.amount.toString()},
      ${prepared.totals?.net ?? null}, ${prepared.totals?.vat ?? null},
      ${prepared.totals ? prepared.policy.vatMode : null},
      ${terms.paymentTerms}, ${terms.creditPeriodDays},
      'SUBMITTED', 0, ${actor}, ${actor}, now(), ${input.stationId ?? null}
    )
  `);
  for (const reference of prepared.refs) {
    await transaction.execute(sql`
      insert into app.supplier_document_delivery_refs (
        id, tenant_id, legal_entity_id, station_id, supplier_document_id,
        delivery_id, allocation_id, linked_by, document_type, kind,
        invoiced_quantity_litres, invoiced_amount
      ) values (
        ${reference.id}, ${context.tenantId}, ${context.legalEntityId}, ${reference.stationId},
        ${id}, ${reference.deliveryId}, ${reference.allocationId}, ${actor},
        ${validated.documentType}, ${reference.kind}, ${reference.invoicedQuantityLitres}, ${reference.invoicedAmount}
      )
    `);
  }
  for (const line of prepared.lines) {
    await transaction.execute(sql`
      insert into app.supplier_document_lines (
        id, tenant_id, legal_entity_id, supplier_document_id, line_no, product_id, line_type, description,
        quantity, unit_price, net_amount, vat_rate, vat_amount, gross_amount, delivery_ref_id
      ) values (
        ${randomUUID()}, ${context.tenantId}, ${context.legalEntityId}, ${id}, ${line.lineNo},
        ${line.productId}, ${line.lineType}, ${line.description}, ${line.quantity}, ${line.unitPrice},
        ${line.netAmount}, ${line.vatRate}, ${line.vatAmount}, ${line.grossAmount},
        ${prepared.lineRefIds.get(line.lineNo) ?? null}
      )
    `);
  }
  return {
    documentId: id,
    state: 'SUBMITTED' as const,
    amount: validated.amount.amount.toString(),
    netAmount: prepared.totals?.net ?? null,
    vatAmount: prepared.totals?.vat ?? null,
    vatMode: prepared.totals ? prepared.policy.vatMode : null,
    paymentTerms: terms.paymentTerms,
    creditPeriodDays: terms.creditPeriodDays,
    dueDate: validated.dueDate ?? null,
    lineCount: prepared.lines.length,
  };
}

export async function postSupplierDocumentInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: {
    documentId: string;
    expectedVersion: number;
    varianceApprovalReason?: string | undefined;
  },
) {
  // Fixed lock order (ADR-018 D6): referenced deliveries by id, then the document.
  const refs = await transaction.execute<PostedRef & { allocation_quantity: string | null }>(sql`
    select r.id, r.station_id, r.delivery_id, r.allocation_id, r.document_type, r.kind,
           r.invoiced_quantity_litres::text, r.invoiced_amount::text,
           a.quantity_litres::text as allocation_quantity
    from app.supplier_document_delivery_refs r
    left join app.fuel_delivery_allocations a
      on a.tenant_id = r.tenant_id and a.id = r.allocation_id
    where r.tenant_id = ${context.tenantId} and r.supplier_document_id = ${input.documentId}
    order by r.delivery_id, r.id
  `);
  const deliveries = await lockDeliveries(
    transaction,
    context.tenantId,
    refs.map((ref) => ref.delivery_id),
  );
  const rows = await transaction.execute<DocumentRow>(sql`
    select id, tenant_id, legal_entity_id, supplier_id, document_type, reference_number,
           document_date, due_date, currency, amount, state, version, submitted_by
    from app.supplier_documents
    where tenant_id = ${context.tenantId}
      and legal_entity_id = ${context.legalEntityId}
      and id = ${input.documentId}
    for update
  `);
  const document = rows[0];
  if (!document) throw new AppError('NOT_FOUND', 'The supplier document was not found');
  if (Number(document.version) !== input.expectedVersion) {
    throw new AppError(
      'CONFLICT',
      'Someone else changed this supplier document. Refresh and try again.',
      {
        expectedVersion: input.expectedVersion,
        actualVersion: Number(document.version),
      },
    );
  }
  assertSupplierDocumentTransition(document.state as never, 'POSTED');

  const labels = new Map<string, string>();
  for (const ref of refs) {
    const delivery = assertDeliveryUsable(deliveries.get(ref.delivery_id), {
      supplierId: document.supplier_id,
      legalEntityId: document.legal_entity_id,
      stationId: ref.station_id,
      kind: ref.kind === 'TRANSPORT' ? 'TRANSPORT' : 'FUEL',
    });
    labels.set(delivery.id, delivery.delivery_note_number);
  }
  if (document.document_type === 'INVOICE') {
    const conflict = await findCoverageConflict(transaction, {
      tenantId: context.tenantId,
      excludeDocumentId: document.id,
      links: refs.map((ref) => ({
        deliveryId: ref.delivery_id,
        allocationId: ref.allocation_id,
        kind: ref.kind === 'TRANSPORT' ? ('TRANSPORT' as const) : ('FUEL' as const),
      })),
      deliveryLabels: labels,
    });
    if (conflict) throw conflict;
  }

  // Defence in depth: the lines (when present) must still add up to the payable header.
  const lines = await transaction.execute<{
    delivery_ref_id: string | null;
    quantity: string;
    net_amount: string;
    gross_amount: string;
  }>(sql`
    select delivery_ref_id, quantity::text, net_amount::text, gross_amount::text
    from app.supplier_document_lines
    where tenant_id = ${context.tenantId} and supplier_document_id = ${document.id}
  `);
  if (lines.length > 0) {
    const gross = lines.reduce(
      (sum, line) => sum.add(decimal(line.gross_amount)),
      new ExactDecimal('0'),
    );
    if (!gross.equals(decimal(document.amount))) {
      throw new AppError(
        'INVARIANT_VIOLATION',
        'This invoice no longer agrees with its lines, so it cannot be posted. Submit a corrected invoice.',
      );
    }
  }

  // Variance against the customizable policy (invoices only; a credit note is a reduction).
  let varianceStatus: 'NOT_EVALUATED' | 'WITHIN_TOLERANCE' | 'FLAGGED' | 'APPROVED' =
    'NOT_EVALUATED';
  let varianceSnapshot: unknown = null;
  let approvalReason: string | null = null;
  if (document.document_type === 'INVOICE' && refs.some((ref) => ref.kind !== 'TRANSPORT')) {
    const policy = await loadPurchasingPolicy(transaction, context.tenantId, document.supplier_id);
    const evaluated = evaluateDocumentVariance({ policy, refs, deliveries, lines });
    const exceeded = evaluated.some((item) => item.result.invoiceExceeded);
    varianceSnapshot = {
      policySource: policy.source,
      action: policy.toleranceAction,
      deliveries: evaluated.map((item) => ({
        deliveryId: item.deliveryId,
        deliveryNoteNumber: item.deliveryNoteNumber,
        findings: item.result.findings,
        skipped: item.result.skipped,
      })),
    };
    if (!exceeded) {
      varianceStatus = 'WITHIN_TOLERANCE';
    } else if (policy.toleranceAction === 'FLAG') {
      varianceStatus = 'FLAGGED';
    } else {
      const reason = input.varianceApprovalReason?.trim();
      const messages = evaluated
        .flatMap((item) => item.result.findings)
        .filter((finding) => finding.severity === 'EXCEPTION')
        .map((finding) => finding.message);
      if (!reason) {
        throw new AppError(
          'CONFLICT',
          `This invoice is outside your purchasing tolerances and needs approval before it can be posted. ${messages.join(' ')} Review the differences, then post again with an approval reason.`,
          { varianceApprovalRequired: true, findings: messages },
        );
      }
      if (
        document.submitted_by === context.authority.membership.membershipId &&
        !(await ownerMayApproveOwnAtLegalEntity(transaction, {
          tenantId: context.tenantId,
          legalEntityId: context.legalEntityId,
          membershipId: context.authority.membership.membershipId,
        }))
      ) {
        throw new AppError(
          'FORBIDDEN',
          'This invoice is outside your purchasing tolerances. Someone other than the person who submitted it must approve and post it.',
          { varianceApprovalRequired: true },
        );
      }
      varianceStatus = 'APPROVED';
      approvalReason = reason;
    }
  }

  await transaction.execute(sql`
    update app.supplier_documents
    set state = 'POSTED', posted_by = ${context.authority.membership.membershipId},
        posted_at = now(), version = version + 1, updated_at = now(),
        variance_status = ${varianceStatus},
        variance_snapshot = ${varianceSnapshot === null ? null : JSON.stringify(varianceSnapshot)}::jsonb,
        variance_approval_reason = ${approvalReason},
        variance_approved_by = ${approvalReason ? context.authority.membership.membershipId : null}
    where tenant_id = ${context.tenantId} and id = ${document.id}
      and version = ${input.expectedVersion}
  `);
  if (refs.length > 0) {
    try {
      await transaction.execute(sql`
        update app.supplier_document_delivery_refs
        set active = true
        where tenant_id = ${context.tenantId} and supplier_document_id = ${document.id}
      `);
    } catch (error) {
      if (uniqueViolationOf(error) !== null) {
        throw new AppError(
          'CONFLICT',
          'Another invoice was posted for the same delivery a moment ago. A delivery can only be invoiced once; refresh and review.',
        );
      }
      throw error;
    }
  }
  await transaction.execute(sql`
    insert into app.supplier_account_movements (
      id, tenant_id, legal_entity_id, supplier_id, movement_type, amount, currency,
      source_type, source_id, effective_date, actor_membership_id
    ) values (
      ${randomUUID()}, ${context.tenantId}, ${context.legalEntityId}, ${document.supplier_id},
      ${document.document_type}, ${document.amount}, 'USD', 'SUPPLIER_DOCUMENT', ${document.id},
      ${document.document_date}, ${context.authority.membership.membershipId}
    )
  `);
  return {
    documentId: document.id,
    state: 'POSTED' as const,
    version: input.expectedVersion + 1,
    varianceStatus,
  };
}

/** Sends a submitted document back before it is posted. Nothing was owed, so no money moves. */
export async function returnSupplierDocumentInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: { documentId: string; expectedVersion: number; reason: string },
) {
  const reason = input.reason.trim();
  if (!reason) throw new AppError('VALIDATION_FAILED', 'A reason for returning is required');
  const rows = await transaction.execute<DocumentRow>(sql`
    select id, tenant_id, legal_entity_id, supplier_id, document_type, reference_number,
           document_date, due_date, currency, amount, state, version, submitted_by
    from app.supplier_documents
    where tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}
      and id = ${input.documentId}
    for update
  `);
  const document = rows[0];
  if (!document) throw new AppError('NOT_FOUND', 'The supplier document was not found');
  if (Number(document.version) !== input.expectedVersion) {
    throw new AppError(
      'CONFLICT',
      'Someone else changed this supplier document. Refresh and try again.',
    );
  }
  assertSupplierDocumentTransition(document.state as never, 'RETURNED');
  await transaction.execute(sql`
    update app.supplier_documents
    set state = 'RETURNED', returned_by = ${context.authority.membership.membershipId},
        returned_at = now(), return_reason = ${reason},
        version = version + 1, updated_at = now()
    where tenant_id = ${context.tenantId} and id = ${document.id}
      and version = ${input.expectedVersion}
  `);
  return {
    documentId: document.id,
    state: 'RETURNED' as const,
    version: input.expectedVersion + 1,
  };
}

/** Locks supplier payments in id order, so two commands that need the same ones cannot cross. */
async function lockSupplierPayments(
  transaction: SupplierTransaction,
  tenantId: string,
  paymentIds: readonly string[],
) {
  const ids = [...new Set(paymentIds)].sort();
  if (ids.length === 0) return;
  await transaction.execute(sql`
    select id from app.supplier_payments
    where tenant_id = ${tenantId}
      and id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
    order by id
    for update
  `);
}

/** Locks supplier documents in id order, so two commands that need the same ones cannot cross. */
async function lockSupplierDocuments(
  transaction: SupplierTransaction,
  tenantId: string,
  documentIds: readonly string[],
) {
  const ids = [...new Set(documentIds)].sort();
  if (ids.length === 0) return;
  await transaction.execute(sql`
    select id from app.supplier_documents
    where tenant_id = ${tenantId}
      and id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
    order by id
    for update
  `);
}

export async function reverseSupplierDocumentInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: { documentId: string; expectedVersion: number; reason: string },
) {
  if (!input.reason.trim())
    throw new AppError('VALIDATION_FAILED', 'A reversal reason is required');
  const rows = await transaction.execute<DocumentRow>(sql`
    select id, tenant_id, legal_entity_id, supplier_id, document_type, reference_number,
           document_date, due_date, currency, amount, state, version, submitted_by
    from app.supplier_documents
    where tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}
      and id = ${input.documentId}
    for update
  `);
  const document = rows[0];
  if (!document) throw new AppError('NOT_FOUND', 'The supplier document was not found');
  if (Number(document.version) !== input.expectedVersion)
    throw new AppError(
      'CONFLICT',
      'Someone else changed this supplier document. Refresh and try again.',
    );
  if (document.document_type !== 'INVOICE') {
    throw new AppError(
      'CONFLICT',
      'Credit-note reversal requires an approved accounting adjustment policy',
    );
  }
  assertSupplierDocumentTransition(document.state as never, 'REVERSED');
  const original = await transaction.execute<{ id: string }>(sql`
    select id from app.supplier_account_movements
    where tenant_id = ${context.tenantId} and source_type = 'SUPPLIER_DOCUMENT'
      and source_id = ${document.id} and movement_type = 'INVOICE'
    limit 1
  `);
  await transaction.execute(sql`
    update app.supplier_documents
    set state = 'REVERSED', reversed_by = ${context.authority.membership.membershipId},
        reversed_at = now(), reversal_reason = ${input.reason.trim()},
        version = version + 1, updated_at = now()
    where tenant_id = ${context.tenantId} and id = ${document.id}
      and version = ${input.expectedVersion}
  `);
  // Reversal reopens the exposure: the delivery links stop covering their deliveries.
  await transaction.execute(sql`
    update app.supplier_document_delivery_refs
    set active = false, released_at = now()
    where tenant_id = ${context.tenantId} and supplier_document_id = ${document.id} and active
  `);
  await transaction.execute(sql`
    insert into app.supplier_account_movements (
      id, tenant_id, legal_entity_id, supplier_id, movement_type, amount, currency,
      source_type, source_id, effective_date, reversal_of_id, actor_membership_id
    ) values (
      ${randomUUID()}, ${context.tenantId}, ${context.legalEntityId}, ${document.supplier_id},
      'ADJUSTMENT', ${document.amount}, 'USD', 'SUPPLIER_DOCUMENT_REVERSAL', ${document.id},
      ${document.document_date}, ${original[0]?.id ?? null}, ${context.authority.membership.membershipId}
    )
  `);
  const readActiveAllocations = () =>
    transaction.execute<{
      id: string;
      payment_id: string;
      amount: string;
    }>(sql`
      select a.id, a.payment_id, a.amount::text
      from app.supplier_payment_allocations a
      where a.tenant_id = ${context.tenantId} and a.document_id = ${document.id}
        and a.state = 'POSTED'
        and not exists (select 1 from app.supplier_payment_allocations r
          where r.tenant_id = a.tenant_id and r.reversal_of_id = a.id and r.state = 'REVERSED')
      order by a.id
    `);
  // Allocation rows are append-only and cannot be row-locked by the application role, so the
  // payments they belong to are locked instead (in id order), and the allocations are read again
  // once the locks are held. This document is already locked, so no new allocation can appear.
  await lockSupplierPayments(
    transaction,
    context.tenantId,
    (await readActiveAllocations()).map((allocation) => allocation.payment_id),
  );
  const allocations = await readActiveAllocations();
  const affectedPayments = new Set<string>();
  for (const allocation of allocations) {
    affectedPayments.add(allocation.payment_id);
    await transaction.execute(sql`
      insert into app.supplier_payment_allocations (
        id, tenant_id, legal_entity_id, supplier_id, payment_id, document_id,
        amount, currency, state, reversal_of_id, allocated_by
      ) values (
        ${randomUUID()}, ${context.tenantId}, ${context.legalEntityId}, ${document.supplier_id},
        ${allocation.payment_id}, ${document.id}, ${allocation.amount}, 'USD', 'REVERSED',
        ${allocation.id}, ${context.authority.membership.membershipId}
      )
    `);
  }
  for (const paymentId of affectedPayments) {
    await transaction.execute(sql`
      update app.supplier_payments set version = version + 1, updated_at = now()
      where tenant_id = ${context.tenantId} and id = ${paymentId}
    `);
  }
  return {
    documentId: document.id,
    state: 'REVERSED' as const,
    reversedAllocationCount: allocations.length,
  };
}

export async function submitSupplierPaymentInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: {
    supplierId: string;
    paymentDate: string;
    amount: string;
    reference: string;
    paymentMethod?: 'STATION_CASH' | 'ECOCASH' | 'BANK' | 'CARD';
    bankAccountId?: string;
  },
) {
  await assertSupplierAndEntity(transaction, context, input.supplierId);
  if (input.paymentMethod === 'BANK' && !input.bankAccountId) {
    throw new AppError('VALIDATION_FAILED', 'Choose the bank account used for this payment.');
  }
  if (input.paymentMethod !== 'BANK' && input.bankAccountId) {
    throw new AppError('VALIDATION_FAILED', 'A bank account can only be used with Bank payment.');
  }
  if (input.bankAccountId) {
    const bankAccounts = await transaction.execute<{ id: string }>(sql`
      select id
      from app.bank_accounts
      where tenant_id = ${context.tenantId}
        and legal_entity_id = ${context.legalEntityId}
        and id = ${input.bankAccountId}
        and status = 'ACTIVE'
        and currency = 'USD'
      limit 1
    `);
    if (!bankAccounts[0]) {
      throw new AppError('NOT_FOUND', 'That bank account is no longer available.');
    }
  }
  const validated = validateSupplierPayment({
    tenantId: context.tenantId,
    legalEntityId: context.legalEntityId,
    supplierId: input.supplierId,
    paymentDate: input.paymentDate,
    currency: 'USD',
    amount: input.amount,
    reference: input.reference,
  });
  const id = randomUUID();
  try {
    await transaction.execute(sql`
      insert into app.supplier_payments (
        id, tenant_id, legal_entity_id, supplier_id, payment_date,
        payment_reference, payment_method, bank_account_id, currency, amount, state, version, created_by,
        submitted_by, submitted_at
      ) values (
        ${id}, ${context.tenantId}, ${context.legalEntityId}, ${input.supplierId},
        ${validated.paymentDate}, ${validated.reference}, ${input.paymentMethod ?? null},
        ${input.bankAccountId ?? null}, 'USD', ${validated.amount.amount.toString()},
        'SUBMITTED', 0, ${context.authority.membership.membershipId},
        ${context.authority.membership.membershipId}, now()
      )
    `);
  } catch (error) {
    if (uniqueViolationOf(error) !== null) {
      throw new AppError(
        'CONFLICT',
        'A payment with this reference already exists for this supplier.',
      );
    }
    throw error;
  }
  return {
    paymentId: id,
    state: 'SUBMITTED' as const,
    amount: validated.amount.amount.toString(),
    paymentMethod: input.paymentMethod ?? null,
    bankAccountId: input.bankAccountId ?? null,
  };
}

export async function postSupplierPaymentInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: { paymentId: string; expectedVersion: number },
) {
  const rows = await transaction.execute<PaymentRow>(sql`
    select id, tenant_id, legal_entity_id, supplier_id, payment_date, payment_reference,
           currency, amount, state, version
    from app.supplier_payments
    where tenant_id = ${context.tenantId}
      and legal_entity_id = ${context.legalEntityId}
      and id = ${input.paymentId}
    for update
  `);
  const payment = rows[0];
  if (!payment) throw new AppError('NOT_FOUND', 'The supplier payment was not found');
  if (Number(payment.version) !== input.expectedVersion) {
    throw new AppError(
      'CONFLICT',
      'Someone else changed this supplier payment. Refresh and try again.',
    );
  }
  assertSupplierPaymentTransition(payment.state as never, 'POSTED');
  await transaction.execute(sql`
    update app.supplier_payments
    set state = 'POSTED', posted_by = ${context.authority.membership.membershipId},
        posted_at = now(), version = version + 1, updated_at = now()
    where tenant_id = ${context.tenantId} and id = ${payment.id}
      and version = ${input.expectedVersion}
  `);
  await transaction.execute(sql`
    insert into app.supplier_account_movements (
      id, tenant_id, legal_entity_id, supplier_id, movement_type, amount, currency,
      source_type, source_id, effective_date, actor_membership_id
    ) values (
      ${randomUUID()}, ${context.tenantId}, ${context.legalEntityId}, ${payment.supplier_id},
      'PAYMENT', ${payment.amount}, 'USD', 'SUPPLIER_PAYMENT', ${payment.id},
      ${payment.payment_date}, ${context.authority.membership.membershipId}
    )
  `);
  return { paymentId: payment.id, state: 'POSTED' as const, version: input.expectedVersion + 1 };
}

export async function allocateSupplierPaymentInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: {
    paymentId: string;
    expectedVersion: number;
    allocations: readonly { documentId: string; amount: string }[];
  },
) {
  const paymentRows = await transaction.execute<PaymentRow>(sql`
    select id, tenant_id, legal_entity_id, supplier_id, payment_date, payment_reference,
           currency, amount, state, version
    from app.supplier_payments
    where tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}
      and id = ${input.paymentId}
    for update
  `);
  const payment = paymentRows[0];
  if (!payment) throw new AppError('NOT_FOUND', 'The supplier payment was not found');
  if (Number(payment.version) !== input.expectedVersion)
    throw new AppError(
      'CONFLICT',
      'Someone else changed this supplier payment. Refresh and try again.',
    );
  const ids = [...new Set(input.allocations.map((item) => item.documentId))].sort();
  if (ids.length !== input.allocations.length)
    throw new AppError('CONFLICT', 'Each document may appear once per allocation command');
  const documents: (DocumentRow & { allocatedAmount: string })[] = [];
  for (const documentId of ids) {
    const rows = await transaction.execute<DocumentRow & { allocated_amount: string }>(sql`
      select d.id, d.tenant_id, d.legal_entity_id, d.supplier_id, d.document_type,
             d.reference_number, d.document_date, d.due_date, d.currency, d.amount,
             d.state, d.version,
             coalesce((select sum(a.amount) from app.supplier_payment_allocations a
               where a.tenant_id = d.tenant_id and a.document_id = d.id and a.state = 'POSTED'
                 and not exists (select 1 from app.supplier_payment_allocations r
                   where r.tenant_id = a.tenant_id and r.reversal_of_id = a.id and r.state = 'REVERSED')), 0)::text as allocated_amount
      from app.supplier_documents d
      where d.tenant_id = ${context.tenantId} and d.legal_entity_id = ${context.legalEntityId}
        and d.id = ${documentId}
      for update
    `);
    if (!rows[0]) throw new AppError('NOT_FOUND', 'A supplier document was not found');
    documents.push({ ...rows[0], allocatedAmount: rows[0].allocated_amount });
  }
  const allocations = validatePaymentAllocations({
    payment: {
      id: payment.id,
      tenantId: payment.tenant_id,
      supplierId: payment.supplier_id,
      amount: money(payment.amount, 'USD'),
      state: payment.state as never,
    },
    documents: documents.map((document) => ({
      id: document.id,
      tenantId: document.tenant_id,
      supplierId: document.supplier_id,
      amount: money(document.amount, 'USD'),
      state: document.state as never,
      allocatedAmount: money(document.allocatedAmount, 'USD'),
      requestedAmount: money(
        input.allocations.find((item) => item.documentId === document.id)!.amount,
        'USD',
      ),
    })),
  });
  for (const allocation of allocations) {
    await transaction.execute(sql`
      insert into app.supplier_payment_allocations (
        id, tenant_id, legal_entity_id, supplier_id, payment_id, document_id,
        amount, currency, state, allocated_by
      ) values (
        ${randomUUID()}, ${context.tenantId}, ${context.legalEntityId}, ${allocation.supplierId},
        ${allocation.paymentId}, ${allocation.documentId}, ${allocation.amount.amount.toString()},
        'USD', 'POSTED', ${context.authority.membership.membershipId}
      )
    `);
  }
  for (const document of documents) {
    const current = decimal(document.allocatedAmount);
    const added = decimal(
      input.allocations.find((item) => item.documentId === document.id)!.amount,
    );
    const total = current.add(added);
    const state = total.equals(decimal(document.amount)) ? 'PAID' : 'PARTIALLY_PAID';
    await transaction.execute(sql`
      update app.supplier_documents
      set state = ${state}, version = version + 1, updated_at = now()
      where tenant_id = ${context.tenantId} and id = ${document.id}
    `);
  }
  await transaction.execute(sql`
    update app.supplier_payments
    set version = version + 1, updated_at = now()
    where tenant_id = ${context.tenantId} and id = ${payment.id}
      and version = ${input.expectedVersion}
  `);
  return {
    paymentId: payment.id,
    allocationCount: allocations.length,
    version: input.expectedVersion + 1,
  };
}

export async function reverseSupplierPaymentInTransaction(
  transaction: SupplierTransaction,
  context: SupplierCommandContext,
  input: { paymentId: string; expectedVersion: number; reason: string },
) {
  if (!input.reason.trim())
    throw new AppError('VALIDATION_FAILED', 'A reversal reason is required');
  const rows = await transaction.execute<PaymentRow>(sql`
    select id, tenant_id, legal_entity_id, supplier_id, payment_date, payment_reference,
           currency, amount, state, version
    from app.supplier_payments
    where tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}
      and id = ${input.paymentId}
    for update
  `);
  const payment = rows[0];
  if (!payment) throw new AppError('NOT_FOUND', 'The supplier payment was not found');
  if (Number(payment.version) !== input.expectedVersion)
    throw new AppError(
      'CONFLICT',
      'Someone else changed this supplier payment. Refresh and try again.',
    );
  assertSupplierPaymentTransition(payment.state as never, 'REVERSED');
  const original = await transaction.execute<{ id: string }>(sql`
    select id from app.supplier_account_movements
    where tenant_id = ${context.tenantId} and source_type = 'SUPPLIER_PAYMENT'
      and source_id = ${payment.id} and movement_type = 'PAYMENT'
    limit 1
  `);
  await transaction.execute(sql`
    update app.supplier_payments
    set state = 'REVERSED', reversed_by = ${context.authority.membership.membershipId},
        reversed_at = now(), reversal_reason = ${input.reason.trim()},
        version = version + 1, updated_at = now()
    where tenant_id = ${context.tenantId} and id = ${payment.id}
      and version = ${input.expectedVersion}
  `);
  await transaction.execute(sql`
    insert into app.supplier_account_movements (
      id, tenant_id, legal_entity_id, supplier_id, movement_type, amount, currency,
      source_type, source_id, effective_date, reversal_of_id, actor_membership_id
    ) values (
      ${randomUUID()}, ${context.tenantId}, ${context.legalEntityId}, ${payment.supplier_id},
      'PAYMENT_REVERSAL', ${payment.amount}, 'USD', 'SUPPLIER_PAYMENT_REVERSAL', ${payment.id},
      ${payment.payment_date}, ${original[0]?.id ?? null}, ${context.authority.membership.membershipId}
    )
  `);
  const readActiveAllocations = () =>
    transaction.execute<{
      id: string;
      document_id: string;
      amount: string;
    }>(sql`
      select a.id, a.document_id, a.amount::text
      from app.supplier_payment_allocations a
      where a.tenant_id = ${context.tenantId} and a.payment_id = ${payment.id}
        and a.state = 'POSTED'
        and not exists (select 1 from app.supplier_payment_allocations r
          where r.tenant_id = a.tenant_id and r.reversal_of_id = a.id and r.state = 'REVERSED')
      order by a.id
    `);
  // Allocation rows are append-only and cannot be row-locked by the application role, so the
  // documents they belong to are locked instead (in id order), and the allocations are read again
  // once the locks are held. This payment is already locked, so no new allocation can appear.
  await lockSupplierDocuments(
    transaction,
    context.tenantId,
    (await readActiveAllocations()).map((allocation) => allocation.document_id),
  );
  const allocations = await readActiveAllocations();
  for (const allocation of allocations) {
    await transaction.execute(sql`
      insert into app.supplier_payment_allocations (
        id, tenant_id, legal_entity_id, supplier_id, payment_id, document_id,
        amount, currency, state, reversal_of_id, allocated_by
      ) values (
        ${randomUUID()}, ${context.tenantId}, ${context.legalEntityId}, ${payment.supplier_id},
        ${payment.id}, ${allocation.document_id}, ${allocation.amount}, 'USD', 'REVERSED',
        ${allocation.id}, ${context.authority.membership.membershipId}
      )
    `);
    await transaction.execute(sql`
      update app.supplier_documents d
      set state = case when exists (
        select 1 from app.supplier_payment_allocations a
        where a.tenant_id = d.tenant_id and a.document_id = d.id and a.state = 'POSTED'
          and not exists (select 1 from app.supplier_payment_allocations r
            where r.tenant_id = a.tenant_id and r.reversal_of_id = a.id and r.state = 'REVERSED')
      ) then 'PARTIALLY_PAID' else 'POSTED' end,
      version = version + 1, updated_at = now()
      where d.tenant_id = ${context.tenantId} and d.id = ${allocation.document_id}
    `);
  }
  return {
    paymentId: payment.id,
    state: 'REVERSED' as const,
    reversedAllocationCount: allocations.length,
  };
}
