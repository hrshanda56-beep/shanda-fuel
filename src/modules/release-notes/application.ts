import 'server-only';

import { createHash, randomUUID } from 'node:crypto';
import { getAuditSigningKey } from '../../platform/config/env';
import { withTenantTransaction } from '../../platform/db/transaction';
import { AppError } from '../../platform/errors';
import { authorize } from '../../platform/security/permissions';
import { appendSecurityEvent } from '../audit/contracts';
import {
  bindSalesDocumentScope,
  resolveSalesDocumentCommandContext,
  runIdempotent,
  type SalesDocumentContext,
  type SalesDocumentTransaction,
} from '../sales-documents/application';
import { RELEASE_NOTE_COMMAND_POLICY, type ReleaseNoteCommandType } from './contracts';

/** Release notes belong to a company (legal entity), exactly like quotations and invoices. */
export type ReleaseNoteContext = SalesDocumentContext;
export type ReleaseNoteTransaction = SalesDocumentTransaction;
export { bindSalesDocumentScope as bindReleaseNoteScope };
export { resolveSalesDocumentCommandContext as resolveReleaseNoteCommandContext };

export function releaseNoteRequestHash(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Runs one command: permission check (with the platform step-up gate for high-risk codes), then
 * in one transaction the idempotency record, the change, and the signed audit event. The audit
 * event carries ids and numbers only, never a stamp or signature picture.
 */
export async function executeReleaseNoteCommand<T>(input: {
  context: ReleaseNoteContext;
  commandType: ReleaseNoteCommandType;
  idempotencyKey: string;
  requestHash: string;
  audit: {
    subjectType: string;
    subjectId: string | ((result: T) => string);
    reason?: string;
    metadata?: Record<string, unknown> | ((result: T) => Record<string, unknown>);
  };
  execute: (transaction: ReleaseNoteTransaction) => Promise<T>;
}): Promise<T> {
  if (!input.idempotencyKey.trim()) {
    throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  }
  const policy = RELEASE_NOTE_COMMAND_POLICY[input.commandType];
  authorize({
    actor: input.context.authority.authorization,
    permissionCode: policy.permissionCode,
    requestedScope: input.context.scope,
  });
  return withTenantTransaction(input.context.authority.transaction, async (transaction) =>
    runIdempotent(
      transaction,
      {
        tenantId: input.context.tenantId,
        commandType: input.commandType,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        namespace: 'ReleaseNote',
      },
      async () => {
        const result = await input.execute(transaction);
        await appendSecurityEvent(
          {
            eventId: randomUUID(),
            tenantId: input.context.tenantId,
            membershipId: input.context.authority.membership.membershipId,
            actorId: input.context.authority.actor.identityId,
            actorType: 'HUMAN',
            actionCode: policy.auditActionCode,
            subjectType: input.audit.subjectType,
            subjectId:
              typeof input.audit.subjectId === 'function'
                ? input.audit.subjectId(result)
                : input.audit.subjectId,
            requestId: input.context.requestId,
            occurredAt: new Date().toISOString(),
            after: result,
            reason: input.audit.reason,
            metadata: {
              legalEntityId: input.context.legalEntityId,
              ...(typeof input.audit.metadata === 'function'
                ? input.audit.metadata(result)
                : (input.audit.metadata ?? {})),
            },
          },
          getAuditSigningKey(),
          transaction,
        );
        return result;
      },
    ),
  );
}
