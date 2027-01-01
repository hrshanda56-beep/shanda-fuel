import 'server-only';

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getAuditSigningKey } from '../../platform/config/env';
import { withTenantTransaction } from '../../platform/db/transaction';
import { appendSecurityEvent } from '../audit/contracts';
import type { AuthenticatedActorContext } from '../identity';
import { buildNoicMemoPdf } from './memo-pdf';
import { getNoicMemoForPrintFromRequest } from './memo-queries';
import { readReleaseNoteContext, releaseNoteScopeQuerySchema } from './queries';

const querySchema = releaseNoteScopeQuerySchema.extend({ memoId: z.string().uuid() });

/** One memo as a PDF. The download is written to the signed audit log before it is handed over. */
export async function downloadNoicMemoPdfFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<{ filename: string; pdf: Buffer }> {
  const input = querySchema.parse(rawInput);
  const memo = await getNoicMemoForPrintFromRequest(request, input, actor);
  const context = await readReleaseNoteContext(request, input, actor);
  const pdf = buildNoicMemoPdf(memo);
  await withTenantTransaction(context.authority.transaction, async (transaction) => {
    await appendSecurityEvent(
      {
        eventId: randomUUID(),
        tenantId: context.tenantId,
        membershipId: context.authority.membership.membershipId,
        actorId: context.authority.actor.identityId,
        actorType: 'HUMAN',
        actionCode: 'RELEASE_NOTE.MEMO_PDF_DOWNLOADED',
        subjectType: 'NOIC_MEMO',
        subjectId: memo.id,
        requestId: context.requestId,
        occurredAt: new Date().toISOString(),
        metadata: {
          legalEntityId: context.legalEntityId,
          docNumber: memo.docNumber,
          status: memo.status,
        },
      },
      getAuditSigningKey(),
      transaction,
    );
  });
  return { filename: `${memo.docNumber}.pdf`, pdf };
}
