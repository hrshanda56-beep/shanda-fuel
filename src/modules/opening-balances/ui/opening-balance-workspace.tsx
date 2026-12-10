'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { Button, Field, FieldError, StatusBadge } from '@/design-system/primitives';
import { Notice, type NoticeTone } from '@/design-system/feedback';
import { Icon } from '@/design-system/icons';
import { formatBusinessDate } from '@/design-system/formatters';
import {
  WIZARD_REVIEW_HINT,
  WizardActions,
  WizardCard,
  WizardStep,
  WizardSummary,
  WizardSummaryRow,
  useWizard,
} from '@/design-system/wizard';
import { WizardMenu } from '@/design-system/wizard-kit';
import { useContextFetch } from '@/modules/context/client-context';
import { StepUpDialog } from '@/modules/setup/ui/step-up-dialog';
import { openingDayProblem, type OpeningBalanceState } from '../domain';
import { OpeningBalancesWizard } from './opening-wizard';
import { RECORDING_FLOOR_DATE } from '@/platform/domain/recording-floor';
import styles from './opening-balances.module.css';

type Batch = Readonly<{
  batchId: string;
  asOfDate: string;
  sourceFilename: string | null;
  state: OpeningBalanceState;
  lineCount: number;
  version: number;
  createdAt: string;
  approvedAt: string | null;
  lockedAt: string | null;
}>;

type Preview = Readonly<{
  valid: boolean;
  sourceHash: string;
  rowCount: number;
  duplicateBatch: { id: string; state: string } | null;
  parserIssues: ReadonlyArray<{ lineNumber: number | null; field: string | null; message: string }>;
  resolutionIssues: ReadonlyArray<{ lineNumber: number; field: string; message: string }>;
}>;

type ApiError = Readonly<{ error?: string; message?: string; details?: { issues?: unknown } }>;

function commandKey(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

/** True when the server wants a fresh identity check before it will make this change. */
async function needsStepUp(response: Response): Promise<boolean> {
  if (response.status !== 403) return false;
  const body = (await response
    .clone()
    .json()
    .catch(() => ({}))) as { code?: string; error?: string };
  return (body.error ?? body.code) === 'STEP_UP_REQUIRED';
}

async function readApiError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as ApiError;
  if (typeof body.message === 'string') return body.message;
  if (typeof body.error === 'string') return body.error;
  return 'The request could not be completed. Nothing was changed.';
}

const COVERS = [
  'Supplier invoices',
  'Customer debt',
  'Station cash',
  'Bank balances',
  'Tank stock',
] as const;

const FILE_ID = 'opening-balance-file';
const DATE_ID = 'opening-balance-date';

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function stateTone(state: Batch['state']): 'informational' | 'positive' | 'warning' {
  return state === 'LOCKED' ? 'positive' : state === 'APPROVED' ? 'informational' : 'warning';
}

type Screen = 'file' | 'date' | 'check';
const SEQUENCE: readonly Screen[] = ['file', 'date', 'check'];

/**
 * The import, one question per screen: which file, which day, then a check before anything is
 * saved. Nothing is saved until the last button. The identity check is asked for by the page that
 * opens this, so it can be shared with approving and locking.
 */
function ImportFlow({
  tenantId,
  today,
  askStepUp,
  onImported,
  onCancel,
}: {
  tenantId: string;
  today?: string;
  /** Asks for a fresh identity check, then runs `retry`. */
  askStepUp: (retry: () => void) => void;
  onImported: () => void;
  onCancel: () => void;
}) {
  const contextFetch = useContextFetch();
  const wizard = useWizard<Screen>({ start: 'file', sequence: SEQUENCE, onCancel });
  const { setErrors } = wizard;
  const [file, setFile] = useState<File | null>(null);
  const [asOfDate, setAsOfDate] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'create' | null>(null);
  // What went wrong with the check or the import, in plain words.
  const [problem, setProblem] = useState<string | null>(null);
  // Kept apart from the wizard's own errors, which clear as soon as the file box changes.
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const checking = useRef(false);

  const issues = useMemo(
    () => [...(preview?.parserIssues ?? []), ...(preview?.resolutionIssues ?? [])],
    [preview],
  );

  function pickFile(next: File | null) {
    setPreview(null);
    setProblem(null);
    if (next && !/\.csv$/i.test(next.name) && next.type !== 'text/csv') {
      setFile(null);
      setFileProblem(
        'That does not look like a CSV file. Choose the CSV supplied for opening balances.',
      );
      return;
    }
    setFile(next);
    setFileProblem(null);
    setErrors({});
  }

  const previewFile = useCallback(async () => {
    if (!file || checking.current) return;
    checking.current = true;
    setBusy('preview');
    setProblem(null);
    try {
      if (file.size > 10_000_000) throw new Error('Each CSV import must be 10 MB or smaller.');
      const response = await contextFetch(
        `/api/opening-balances?tenantId=${encodeURIComponent(tenantId)}`,
        { method: 'POST', headers: { 'content-type': 'text/csv' }, body: await file.text() },
      );
      if (!response.ok) throw new Error(await readApiError(response));
      setPreview((await response.json()) as Preview);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The CSV could not be checked.');
      setPreview(null);
    } finally {
      checking.current = false;
      setBusy(null);
    }
  }, [contextFetch, file, tenantId]);

  async function createBatch() {
    if (!file || !asOfDate || !preview?.valid) {
      setProblem('Check a valid CSV and choose the opening date before importing.');
      return;
    }
    const dayProblem = openingDayProblem(asOfDate, today ?? '9999-12-31');
    if (dayProblem) {
      setProblem(dayProblem);
      return;
    }
    setBusy('create');
    setProblem(null);
    try {
      const response = await contextFetch('/api/opening-balances', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': commandKey('opening-create'),
        },
        body: JSON.stringify({
          commandType: 'CreateOpeningBalanceBatch',
          tenantId,
          asOfDate,
          sourceFilename: file.name,
          csv: await file.text(),
        }),
      });
      if (await needsStepUp(response)) {
        askStepUp(() => void createBatch());
        return;
      }
      if (!response.ok) throw new Error(await readApiError(response));
      onImported();
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : 'The opening balances could not be imported.',
      );
    } finally {
      setBusy(null);
    }
  }

  const shown = { ...wizard, total: SEQUENCE.length };

  if (wizard.step === 'file') {
    return (
      <WizardStep
        wizard={shown}
        title="Which file are you importing?"
        hint="Drafts do not change your ledgers until you lock them."
      >
        <input
          id={FILE_ID}
          className={styles.fileInput}
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
        />
        <label
          htmlFor={FILE_ID}
          className={[styles.drop, file ? styles.dropFilled : '', dragging ? styles.dropActive : '']
            .filter(Boolean)
            .join(' ')}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            pickFile(event.dataTransfer.files?.[0] ?? null);
          }}
        >
          <span className={styles.dropIcon} aria-hidden="true">
            <Icon name={file ? 'check-circle' : 'inbox'} size="md" />
          </span>
          <span className={styles.dropText}>
            <span className={styles.dropMain}>{file ? file.name : 'Choose the CSV file'}</span>
            <span className={styles.dropSub}>
              {file ? fileSize(file.size) : 'Or drop it here. CSV only, up to 10 MB.'}
            </span>
          </span>
          <span className={styles.dropAction}>{file ? 'Change file' : 'Browse'}</span>
        </label>
        <FieldError id={`${FILE_ID}-error`} error={wizard.errors[FILE_ID] ?? fileProblem} />
        <ul className={styles.covers} aria-label="What the file can hold">
          <li className={styles.coversLabel}>The file can hold</li>
          {COVERS.map((item) => (
            <li key={item} className={styles.pill}>
              {item}
            </li>
          ))}
        </ul>
        <WizardActions
          wizard={wizard}
          onContinue={() =>
            wizard.advance(
              file ? {} : { [FILE_ID]: 'Choose the CSV file supplied for opening balances.' },
              'date',
            )
          }
        />
      </WizardStep>
    );
  }

  if (wizard.step === 'date') {
    return (
      <WizardStep
        wizard={shown}
        title="What day are these figures for?"
        hint="The day the figures are true for. It cannot be in the future."
      >
        <Field id={DATE_ID} label="Opening date" error={wizard.errors[DATE_ID]}>
          <input
            id={DATE_ID}
            type="date"
            min={RECORDING_FLOOR_DATE}
            max={today}
            value={asOfDate}
            onChange={(event) => setAsOfDate(event.target.value)}
          />
        </Field>
        <WizardActions
          wizard={wizard}
          onContinue={() => {
            const dayProblem = asOfDate
              ? openingDayProblem(asOfDate, today ?? '9999-12-31')
              : 'Choose the day the figures are true for.';
            const moved = wizard.advance(
              dayProblem ? { [DATE_ID]: dayProblem } : {},
              'check',
              'check',
            );
            // The file is read as the check screen opens, unless it was already read and is unchanged.
            if (moved && !preview) void previewFile();
          }}
        />
      </WizardStep>
    );
  }

  const ready = preview?.valid === true;
  const failedToCheck = !preview && problem !== null && busy === null;
  return (
    <WizardStep wizard={shown} title="Check your file" hint={WIZARD_REVIEW_HINT}>
      <WizardSummary>
        <WizardSummaryRow label="File" onChange={() => wizard.change('file')}>
          {file?.name ?? 'No file chosen'}{' '}
          {file ? <span className={styles.fileMeta}>{fileSize(file.size)}</span> : null}
        </WizardSummaryRow>
        <WizardSummaryRow label="Opening date" onChange={() => wizard.change('date')}>
          {asOfDate ? formatBusinessDate(asOfDate) : 'Not chosen'}
        </WizardSummaryRow>
        {ready && preview ? (
          <WizardSummaryRow label="Lines checked">{preview.rowCount}</WizardSummaryRow>
        ) : null}
      </WizardSummary>
      <div className={styles.feedback} role="status" aria-live="polite">
        {busy === 'preview' ? (
          <p className={styles.checking}>Checking every line. Nothing is saved.</p>
        ) : null}
        {problem ? <Notice tone="critical">{problem}</Notice> : null}
        {preview ? (
          <Notice
            tone={ready ? 'positive' : 'warning'}
            title={ready ? 'Ready to import' : 'Corrections needed'}
          >
            {preview.duplicateBatch ? <p>This exact file has already been imported.</p> : null}
            {issues.length > 0 ? (
              <>
                <ul className={styles.issues}>
                  {issues.slice(0, 20).map((issue, index) => (
                    <li key={`${issue.lineNumber ?? 'header'}-${issue.field ?? 'csv'}-${index}`}>
                      {issue.lineNumber ? `Line ${issue.lineNumber}: ` : ''}
                      {issue.message}
                    </li>
                  ))}
                </ul>
                {issues.length > 20 ? (
                  <p className={styles.issuesMore}>
                    And {issues.length - 20} more. Fix these first, then choose the file again.
                  </p>
                ) : null}
              </>
            ) : (
              <p>
                Every line was read. It will be saved as a draft that you approve and lock later.
              </p>
            )}
          </Notice>
        ) : null}
      </div>
      <WizardActions
        wizard={wizard}
        busy={busy !== null}
        continueLabel={
          ready
            ? 'Import as draft'
            : failedToCheck
              ? 'Check again'
              : preview
                ? 'Choose another file'
                : 'Checking…'
        }
        onContinue={() => {
          if (busy !== null) return;
          if (ready) void createBatch();
          else if (failedToCheck) void previewFile();
          else if (preview) wizard.go('file');
        }}
      />
    </WizardStep>
  );
}

export function OpeningBalanceWorkspace({
  tenantId,
  initialBatches,
  today,
  stations = [],
}: {
  tenantId: string;
  initialBatches: readonly Batch[];
  /** Today at the company's stations: the last day an opening figure can be dated. */
  today?: string;
  /** The stations opening figures can be typed in for. */
  stations?: readonly { id: string; name: string }[];
}) {
  const contextFetch = useContextFetch();
  const [batches, setBatches] = useState<readonly Batch[]>(initialBatches);
  // With nothing brought in yet the first thing to do is to bring figures in, so the page opens on
  // the choice of how.
  const [view, setView] = useState<'choose' | 'station' | 'type' | 'import' | 'list'>(
    initialBatches.length === 0 ? 'choose' : 'list',
  );
  const [station, setStation] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: NoticeTone } | null>(null);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const stepUpRetry = useRef<(() => void) | null>(null);

  const loadBatches = useCallback(async () => {
    const response = await contextFetch(
      `/api/opening-balances?tenantId=${encodeURIComponent(tenantId)}`,
      { cache: 'no-store' },
    );
    if (!response.ok) throw new Error(await readApiError(response));
    // The list endpoint answers with the batches themselves; accept a wrapped list too, and never
    // put anything but a list into state (a missing list used to crash the page after a save).
    const body = (await response.json()) as readonly Batch[] | { batches?: readonly Batch[] };
    const list = Array.isArray(body) ? body : (body as { batches?: readonly Batch[] }).batches;
    if (!Array.isArray(list))
      throw new Error('The list of batches came back in an unexpected form.');
    setBatches(list);
  }, [contextFetch, tenantId]);

  function askStepUp(retry: () => void) {
    stepUpRetry.current = retry;
    setStepUpOpen(true);
  }

  async function imported() {
    try {
      await loadBatches();
      setNotice({
        text: 'Opening balances imported as a draft. Review it before approval.',
        tone: 'positive',
      });
    } catch {
      setNotice({
        text: 'The opening balances were imported, but the list could not be refreshed. Reload the page to see them.',
        tone: 'warning',
      });
    }
    setView('list');
  }

  async function transition(
    batch: Batch,
    commandType: 'ApproveOpeningBalanceBatch' | 'LockOpeningBalanceBatch',
  ) {
    setBusy(batch.batchId);
    setNotice(null);
    try {
      const response = await contextFetch('/api/opening-balances', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': commandKey(commandType) },
        body: JSON.stringify({
          commandType,
          tenantId,
          batchId: batch.batchId,
          expectedVersion: batch.version,
        }),
      });
      if (await needsStepUp(response)) {
        askStepUp(() => void transition(batch, commandType));
        return;
      }
      if (!response.ok) throw new Error(await readApiError(response));
      setNotice({
        text: commandType.startsWith('Approve')
          ? 'Draft approved. It is ready to be locked.'
          : 'Opening balances locked and posted.',
        tone: 'positive',
      });
      await loadBatches();
    } catch (error) {
      setNotice({
        text:
          error instanceof Error
            ? error.message
            : 'The batch could not be advanced. Refresh and try again.',
        tone: 'critical',
      });
    } finally {
      setBusy(null);
    }
  }

  function startAdding() {
    setNotice(null);
    setView('choose');
  }

  function chooseHow(how: 'type' | 'file') {
    if (how === 'file') return setView('import');
    // One station needs no question; with several, ask which one the figures are for.
    if (stations.length === 1) {
      setStation(stations[0] ?? null);
      return setView('type');
    }
    setView('station');
  }

  /** Back from typing the figures in: whatever was saved shows in the list. */
  async function typedClosed() {
    try {
      await loadBatches();
    } catch {
      setNotice({
        text: 'The list could not be refreshed. Reload the page to see what was saved.',
        tone: 'warning',
      });
    }
    setView('list');
  }

  return (
    <>
      {view === 'choose' ? (
        <WizardCard>
          <WizardMenu<'type' | 'file'>
            title="How do you want to bring in your opening figures?"
            hint="Either way, nothing changes your ledgers until you approve and lock it."
            name="opening-how"
            onPick={chooseHow}
            onCancel={() => setView('list')}
            options={[
              {
                value: 'type',
                label: 'Type them in',
                detail: 'One question at a time, for one station. Best for a single station.',
              },
              {
                value: 'file',
                label: 'Import a CSV file',
                detail: 'One spreadsheet for the whole company, from your old system.',
              },
            ]}
          />
        </WizardCard>
      ) : view === 'station' ? (
        <WizardCard>
          <WizardMenu<string>
            title="Which station are the figures for?"
            name="opening-station"
            onPick={(id) => {
              setStation(stations.find((candidate) => candidate.id === id) ?? null);
              setView('type');
            }}
            onCancel={() => setView('choose')}
            cancelLabel="Back"
            options={stations.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
          />
        </WizardCard>
      ) : view === 'type' && station ? (
        <WizardCard ownDraft>
          <OpeningBalancesWizard
            tenantId={tenantId}
            stationId={station.id}
            stationName={station.name}
            onClose={() => void typedClosed()}
          />
        </WizardCard>
      ) : view === 'import' ? (
        <WizardCard>
          <ImportFlow
            tenantId={tenantId}
            today={today}
            askStepUp={askStepUp}
            onImported={() => void imported()}
            onCancel={() => setView('choose')}
          />
        </WizardCard>
      ) : (
        <WizardCard wide>
          <div className={styles.list}>
            <div className={styles.listHead}>
              <div className={styles.listText}>
                <h2 className={styles.listTitle}>Imported batches</h2>
                <p className={styles.listNote}>
                  Approve a draft, then lock it to post the figures.
                </p>
              </div>
              {batches.length > 0 ? (
                <Button onClick={startAdding}>Add opening figures</Button>
              ) : null}
            </div>
            {notice ? (
              <div role="status" aria-live="polite">
                <Notice tone={notice.tone}>{notice.text}</Notice>
              </div>
            ) : null}
            {batches.length === 0 ? (
              <div className={styles.empty}>
                <p className={styles.emptyTitle}>No batches yet</p>
                <p className={styles.emptyText}>
                  Type your opening figures in, or import a CSV, before go-live.
                </p>
                <Button onClick={startAdding}>Add opening figures</Button>
              </div>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <caption className="sr-only">Opening balance batches</caption>
                  <thead>
                    <tr>
                      <th>File</th>
                      <th>Opening date</th>
                      <th>Lines</th>
                      <th>Status</th>
                      <th>
                        <span className="sr-only">Action</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map((batch) => (
                      <tr key={batch.batchId}>
                        <th scope="row">
                          <span className={styles.fileName}>
                            {batch.sourceFilename ?? 'Unnamed CSV'}
                          </span>
                        </th>
                        <td data-label="Opening date">{formatBusinessDate(batch.asOfDate)}</td>
                        <td data-label="Lines">{batch.lineCount}</td>
                        <td data-label="Status">
                          <StatusBadge tone={stateTone(batch.state)}>
                            {batch.state === 'DRAFT'
                              ? 'Draft'
                              : batch.state === 'APPROVED'
                                ? 'Approved'
                                : 'Locked'}
                          </StatusBadge>
                        </td>
                        <td>
                          {batch.state === 'DRAFT' ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => void transition(batch, 'ApproveOpeningBalanceBatch')}
                              disabled={busy !== null}
                              loading={busy === batch.batchId}
                            >
                              Approve
                            </Button>
                          ) : batch.state === 'APPROVED' ? (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => void transition(batch, 'LockOpeningBalanceBatch')}
                              disabled={busy !== null}
                              loading={busy === batch.batchId}
                            >
                              Lock and post
                            </Button>
                          ) : (
                            <span className={styles.finalNote}>
                              <Icon name="lock" />
                              Cannot be changed
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </WizardCard>
      )}
      <StepUpDialog
        open={stepUpOpen}
        tenantId={tenantId}
        description="Changing opening balances needs a fresh identity check. Nothing is changed until you confirm."
        confirmLabel="Confirm and continue"
        onCancel={() => {
          stepUpRetry.current = null;
          setStepUpOpen(false);
        }}
        onVerified={() => {
          const retry = stepUpRetry.current;
          stepUpRetry.current = null;
          setStepUpOpen(false);
          retry?.();
        }}
      />
    </>
  );
}
