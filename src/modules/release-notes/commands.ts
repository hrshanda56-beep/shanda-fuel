import 'server-only';

import { AppError } from '../../platform/errors';
import {
  executeReleaseNoteCommand,
  releaseNoteRequestHash,
  resolveReleaseNoteCommandContext,
  type ReleaseNoteContext,
  type ReleaseNoteTransaction,
} from './application';
import {
  RELEASE_NOTE_COMMAND_SCHEMAS,
  RELEASE_NOTE_COMMAND_TYPES,
  type ReleaseNoteCommandInput,
  type ReleaseNoteCommandType,
} from './contracts';
import {
  approveReleaseNoteSignatureInTransaction,
  discardReleaseNoteDraftInTransaction,
  issueReleaseNoteInTransaction,
  saveReleaseNoteDraftInTransaction,
  saveReleaseNoteDepotInTransaction,
  saveReleaseNoteDriverInTransaction,
  saveReleaseNoteSettingsInTransaction,
  saveReleaseNoteSignatoryInTransaction,
  saveReleaseNoteTruckInTransaction,
  seedReleaseNoteDepotsInTransaction,
  setReleaseNoteStampInTransaction,
  voidReleaseNoteInTransaction,
} from './persistence';
import { cancelNoicMemoInTransaction, saveNoicMemoInTransaction } from './memo-persistence';
import { cancelNoicSordInTransaction, recordNoicSordInTransaction } from './sord-persistence';
import {
  cancelCustomerLoadInTransaction,
  recordCustomerLoadInTransaction,
  setCustomerLoadTransportInTransaction,
} from './load-persistence';

type Handler<T extends ReleaseNoteCommandType> = {
  subjectType: string;
  subjectId: (input: ReleaseNoteCommandInput<T>, result: Record<string, unknown>) => string;
  reason?: (input: ReleaseNoteCommandInput<T>) => string | undefined;
  /** 201 when the command makes a new record, 200 when it changes one that exists. */
  created: boolean | ((input: ReleaseNoteCommandInput<T>) => boolean);
  run: (
    transaction: ReleaseNoteTransaction,
    context: ReleaseNoteContext,
    input: ReleaseNoteCommandInput<T>,
  ) => Promise<Record<string, unknown>>;
};

const noteId = (_: unknown, result: Record<string, unknown>) => String(result.documentId);

const HANDLERS: { [T in ReleaseNoteCommandType]: Handler<T> } = {
  RecordCustomerLoad: {
    subjectType: 'CUSTOMER_LOAD',
    subjectId: (_input, result) => String(result.loadId),
    created: true,
    run: recordCustomerLoadInTransaction,
  },
  SetCustomerLoadTransport: {
    subjectType: 'CUSTOMER_LOAD',
    subjectId: (_input, result) => String(result.loadId),
    created: false,
    run: setCustomerLoadTransportInTransaction,
  },
  CancelCustomerLoad: {
    subjectType: 'CUSTOMER_LOAD',
    subjectId: (_input, result) => String(result.loadId),
    reason: (input) => input.reason,
    created: false,
    run: cancelCustomerLoadInTransaction,
  },
  RecordNoicSord: {
    subjectType: 'NOIC_SORD',
    subjectId: (_input, result) => String(result.sordId),
    created: true,
    run: recordNoicSordInTransaction,
  },
  CancelNoicSord: {
    subjectType: 'NOIC_SORD',
    subjectId: (_input, result) => String(result.sordId),
    reason: (input) => input.reason,
    created: false,
    run: cancelNoicSordInTransaction,
  },
  SaveNoicMemo: {
    subjectType: 'NOIC_MEMO',
    subjectId: (_input, result) => String(result.memoId),
    created: true,
    run: saveNoicMemoInTransaction,
  },
  CancelNoicMemo: {
    subjectType: 'NOIC_MEMO',
    subjectId: (_input, result) => String(result.memoId),
    reason: (input) => input.reason,
    created: false,
    run: cancelNoicMemoInTransaction,
  },
  SaveReleaseNoteSettings: {
    subjectType: 'RELEASE_NOTE_SETTINGS',
    subjectId: (_input, result) => String(result.settingsId),
    created: false,
    run: saveReleaseNoteSettingsInTransaction,
  },
  SetReleaseNoteStamp: {
    subjectType: 'RELEASE_NOTE_SETTINGS',
    subjectId: (_input, result) => String(result.settingsId),
    created: false,
    run: setReleaseNoteStampInTransaction,
  },
  SaveReleaseNoteSignatory: {
    subjectType: 'RELEASE_NOTE_SIGNATORY',
    subjectId: (_input, result) => String(result.signatoryId),
    created: (input) => !input.signatoryId,
    run: saveReleaseNoteSignatoryInTransaction,
  },
  SaveReleaseNoteTruck: {
    subjectType: 'RELEASE_NOTE_TRUCK',
    subjectId: (_input, result) => String(result.truckId),
    created: (input) => !input.truckId,
    run: saveReleaseNoteTruckInTransaction,
  },
  SaveReleaseNoteDepot: {
    subjectType: 'RELEASE_NOTE_DEPOT',
    subjectId: (_input, result) => String(result.depotId),
    created: (input) => !input.depotId,
    run: saveReleaseNoteDepotInTransaction,
  },
  SeedReleaseNoteDepots: {
    subjectType: 'RELEASE_NOTE_DEPOT',
    subjectId: (_input, result) => String(result.firstDepotId ?? 'none'),
    created: false,
    run: seedReleaseNoteDepotsInTransaction,
  },
  SaveReleaseNoteDriver: {
    subjectType: 'RELEASE_NOTE_DRIVER',
    subjectId: (_input, result) => String(result.driverId),
    created: (input) => !input.driverId,
    run: saveReleaseNoteDriverInTransaction,
  },
  SaveReleaseNoteDraft: {
    subjectType: 'RELEASE_NOTE',
    subjectId: noteId,
    created: true,
    run: saveReleaseNoteDraftInTransaction,
  },
  ApproveReleaseNoteSignature: {
    subjectType: 'RELEASE_NOTE',
    subjectId: noteId,
    created: false,
    run: approveReleaseNoteSignatureInTransaction,
  },
  IssueReleaseNote: {
    subjectType: 'RELEASE_NOTE',
    subjectId: noteId,
    created: false,
    run: issueReleaseNoteInTransaction,
  },
  DiscardReleaseNoteDraft: {
    subjectType: 'RELEASE_NOTE',
    subjectId: noteId,
    created: false,
    run: discardReleaseNoteDraftInTransaction,
  },
  VoidReleaseNote: {
    subjectType: 'RELEASE_NOTE',
    subjectId: noteId,
    reason: (input) => input.reason,
    created: false,
    run: voidReleaseNoteInTransaction,
  },
};

function assertReleaseNoteCommandType(value: unknown): ReleaseNoteCommandType {
  if (
    typeof value === 'string' &&
    (RELEASE_NOTE_COMMAND_TYPES as readonly string[]).includes(value)
  ) {
    return value as ReleaseNoteCommandType;
  }
  throw new AppError('VALIDATION_FAILED', 'Unknown release note command');
}

export async function executeReleaseNoteCommandFromRequest(
  request: Request,
  body: unknown,
): Promise<{ status: 200 | 201; body: Record<string, unknown> }> {
  const commandType = assertReleaseNoteCommandType(
    typeof body === 'object' && body !== null && 'commandType' in body
      ? (body as { commandType: unknown }).commandType
      : undefined,
  );
  const parsed = RELEASE_NOTE_COMMAND_SCHEMAS[commandType].safeParse(body);
  if (!parsed.success) {
    throw new AppError('VALIDATION_FAILED', 'The release note command is invalid', {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  const input = parsed.data as never as ReleaseNoteCommandInput<ReleaseNoteCommandType> & {
    tenantId: string;
    legalEntityId: string;
  };
  const handler = HANDLERS[commandType] as unknown as Handler<ReleaseNoteCommandType>;
  const context = await resolveReleaseNoteCommandContext({
    request,
    tenantId: input.tenantId,
    legalEntityId: input.legalEntityId,
  });
  const result = await executeReleaseNoteCommand<Record<string, unknown>>({
    context,
    commandType,
    idempotencyKey: request.headers.get('idempotency-key') ?? '',
    // The hash covers the whole request, so a retry with the same key but a different stamp or
    // signature picture is refused rather than treated as the same request.
    requestHash: releaseNoteRequestHash(input),
    audit: {
      subjectType: handler.subjectType,
      subjectId: (value) => handler.subjectId(input as never, value),
      reason: handler.reason?.(input as never),
    },
    execute: (transaction) => handler.run(transaction, context, input as never),
  });
  const created =
    typeof handler.created === 'function' ? handler.created(input as never) : handler.created;
  return { status: created ? 201 : 200, body: result };
}
