import 'server-only';

import { requestLocale } from '../../platform/i18n/server';
import { inLanguage } from '../reporting/pdf-language';
import { randomUUID } from 'node:crypto';
import { getAuditSigningKey } from '../../platform/config/env';
import { withTenantTransaction } from '../../platform/db/transaction';
import { authorize } from '../../platform/security/permissions';
import { appendSecurityEvent } from '../audit/contracts';
import type { AuthenticatedActorContext } from '../identity';
import { resolveSalesDocumentReadContext } from '../sales-documents/read-context';
import { buildReleaseNotePdf } from './pdf';
import {
  getReleaseNoteFromRequest,
  getReleaseNoteLetterheadFromRequest,
  releaseNoteDetailQuerySchema,
} from './queries';

/**
 * The PDF of one release note, built from the stored copy. A draft downloads as a preview
 * (marked "DRAFT") using today's company details. Same authorisation as viewing, and the
 * download is written to the signed audit log; if that cannot be written nothing is handed over.
 */
export async function downloadReleaseNotePdfFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<{ filename: string; pdf: Buffer }> {
  const input = releaseNoteDetailQuerySchema.parse(rawInput);
  const note = await getReleaseNoteFromRequest(request, input, actor, { withPictures: true });
  const context = await resolveSalesDocumentReadContext({
    request,
    tenantId: input.tenantId,
    legalEntityId: input.legalEntityId,
    authenticatedActor: actor,
  });
  authorize({
    actor: context.authority.authorization,
    permissionCode: 'release_note.view',
    requestedScope: context.scope,
  });
  let printable = note;
  if (!note.letterhead) {
    const letterhead = await getReleaseNoteLetterheadFromRequest(
      request,
      { tenantId: input.tenantId, legalEntityId: input.legalEntityId },
      actor,
    );
    if (letterhead) printable = { ...note, letterhead: { ...letterhead } };
  }
  const pdf = inLanguage(requestLocale(request), () => buildReleaseNotePdf(printable));
  await withTenantTransaction(context.authority.transaction, async (transaction) => {
    await appendSecurityEvent(
      {
        eventId: randomUUID(),
        tenantId: context.tenantId,
        membershipId: context.authority.membership.membershipId,
        actorId: context.authority.actor.identityId,
        actorType: 'HUMAN',
        actionCode: 'RELEASE_NOTE.PDF_DOWNLOADED',
        subjectType: 'RELEASE_NOTE',
        subjectId: note.id,
        requestId: context.requestId,
        occurredAt: new Date().toISOString(),
        metadata: {
          legalEntityId: context.legalEntityId,
          docNumber: note.docNumber,
          status: note.status,
        },
      },
      getAuditSigningKey(),
      transaction,
    );
  });
  const base = note.docNumber ?? 'release-note-draft';
  return { filename: `${base.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`, pdf };
}
