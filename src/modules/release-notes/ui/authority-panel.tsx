'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Button, Card, ErrorState, Field, StatusBadge } from '@/design-system/primitives';
import { Select } from '@/design-system/forms';
import { Modal } from '@/design-system/modal';
import { friendlyDate } from '../../sales-documents/format';
import { useReleaseNoteCommand } from './use-release-note-command';
import { PICTURE_ACCEPT, isPictureFileType, makePictureJpeg } from '../picture-image';
import type { ReleaseNoteRegister, ReleaseNoteSignatoryRow } from '../queries';
import styles from './release-notes.module.css';

const dataUrl = (jpeg: string) => `data:image/jpeg;base64,${jpeg}`;

/**
 * The company stamp, the people who sign, and their stored signatures. Owner only: the page never
 * shows this tab to anyone else, and the server refuses the commands for anyone else too. Each
 * change needs a fresh identity check and is written to the signed audit log.
 */
export function AuthorityPanel({
  tenantId,
  legalEntityId,
  register,
  onChanged,
}: {
  tenantId: string;
  legalEntityId: string;
  register: ReleaseNoteRegister;
  onChanged: (message: string) => void;
}) {
  const command = useReleaseNoteCommand(tenantId);
  const scope = { tenantId, legalEntityId };
  const settings = register.settings;
  const stampInput = useRef<HTMLInputElement>(null);
  const signatureInput = useRef<HTMLInputElement>(null);
  const [pictureError, setPictureError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ row: ReleaseNoteSignatoryRow | null } | null>(null);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  /** undefined keeps the stored signature, null removes it, a string is a new picture. */
  const [signature, setSignature] = useState<string | null | undefined>(undefined);
  const [prefix, setPrefix] = useState(settings.numberPrefix);

  async function pick(file: File | undefined, kind: 'signature' | 'stamp'): Promise<string | null> {
    setPictureError(null);
    if (!file) return null;
    if (!isPictureFileType(file.type)) {
      setPictureError('Choose a PNG, JPEG or SVG picture.');
      return null;
    }
    try {
      return await makePictureJpeg(file, kind);
    } catch {
      setPictureError('That picture could not be used. Try a smaller or clearer one.');
      return null;
    }
  }

  async function onStamp(file: File | undefined) {
    const jpeg = await pick(file, 'stamp');
    if (!jpeg) return;
    void command.send(
      {
        commandType: 'SetReleaseNoteStamp',
        ...scope,
        ...(settings.version !== null ? { expectedVersion: settings.version } : {}),
        stampJpegBase64: jpeg,
      },
      () => onChanged('The stamp is saved. You have allowed it to be put on release notes.'),
    );
    if (stampInput.current) stampInput.current.value = '';
  }

  function removeStamp() {
    void command.send(
      {
        commandType: 'SetReleaseNoteStamp',
        ...scope,
        ...(settings.version !== null ? { expectedVersion: settings.version } : {}),
        stampJpegBase64: null,
      },
      () =>
        onChanged(
          'The stamp was removed. Notes already issued keep the stamp they were issued with.',
        ),
    );
  }

  function savePrefix() {
    void command.send(
      {
        commandType: 'SaveReleaseNoteSettings',
        ...scope,
        ...(settings.version !== null ? { expectedVersion: settings.version } : {}),
        numberPrefix: prefix,
      },
      () => onChanged('Numbering saved.'),
    );
  }

  function openSignatory(row: ReleaseNoteSignatoryRow | null) {
    setName(row?.fullName ?? '');
    setTitle(row?.jobTitle ?? '');
    setStatus(row?.status ?? 'ACTIVE');
    setSignature(undefined);
    setPictureError(null);
    command.setError(null);
    setEditing({ row });
  }

  function submitSignatory(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    if (!name.trim()) {
      command.setError('Type the name of the person who signs.');
      return;
    }
    void command.send(
      {
        commandType: 'SaveReleaseNoteSignatory',
        ...scope,
        ...(editing.row
          ? { signatoryId: editing.row.signatoryId, expectedVersion: editing.row.version }
          : {}),
        fullName: name,
        jobTitle: title,
        ...(signature !== undefined ? { signatureJpegBase64: signature } : {}),
        status,
      },
      () => {
        setEditing(null);
        onChanged('Saved. The signature is allowed to be put on release notes.');
      },
    );
  }

  const shownSignature =
    signature === undefined ? (editing?.row?.signatureJpegBase64 ?? null) : signature;

  return (
    <div className={styles.page}>
      <div className={styles.notice} role="note">
        The stamp and stored signatures can only be loaded by you, the owner. Loading one is you
        allowing it to be put on release notes, and each use is recorded. Anything already issued
        keeps the stamp and signature it was issued with.
      </div>
      {command.error && !editing ? (
        <ErrorState title="That did not go through" message={command.error} />
      ) : null}
      {pictureError && !editing ? <ErrorState title="Picture" message={pictureError} /> : null}

      <section className={styles.card}>
        <h3 className={styles.sectionTitle}>Company stamp</h3>
        <div className={styles.pictureBox}>
          {settings.stampJpegBase64 ? (
            // eslint-disable-next-line @next/next/no-img-element -- a small stored picture, shown as is
            <img src={dataUrl(settings.stampJpegBase64)} alt="The company stamp" />
          ) : (
            <span className={styles.muted}>No stamp stored yet.</span>
          )}
        </div>
        {settings.stampAllowedAt ? (
          <p className={styles.muted} style={{ margin: 0 }}>
            Allowed by you on {friendlyDate(settings.stampAllowedAt.slice(0, 10))}.
          </p>
        ) : null}
        <div className={styles.actions}>
          <input
            ref={stampInput}
            type="file"
            accept={PICTURE_ACCEPT}
            hidden
            onChange={(e) => void onStamp(e.target.files?.[0])}
          />
          <Button
            variant="secondary"
            loading={command.busy}
            onClick={() => stampInput.current?.click()}
          >
            {settings.hasStamp ? 'Replace the stamp' : 'Add the stamp'}
          </Button>
          {settings.hasStamp ? (
            <Button variant="quiet" onClick={removeStamp}>
              Remove
            </Button>
          ) : null}
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>People who sign</h3>
          <Button variant="secondary" onClick={() => openSignatory(null)}>
            Add a person
          </Button>
        </div>
        {register.signatories.length === 0 ? (
          <p className={styles.muted}>Nobody yet. Notes can still be signed by hand.</p>
        ) : (
          <Card>
            {register.signatories.map((person) => (
              <button
                key={person.signatoryId}
                type="button"
                className={styles.row}
                onClick={() => openSignatory(person)}
              >
                <span>
                  <span className={styles.rowTitle}>{person.fullName}</span>
                  <span className={styles.rowMeta} style={{ display: 'block' }}>
                    {person.jobTitle ?? 'No title'} ·{' '}
                    {person.hasSignature
                      ? 'Signature stored'
                      : 'No signature stored (signs by hand)'}
                  </span>
                </span>
                {person.status === 'INACTIVE' ? (
                  <StatusBadge tone="pending">Not in use</StatusBadge>
                ) : (
                  <span />
                )}
              </button>
            ))}
          </Card>
        )}
      </section>

      <section className={styles.card}>
        <h3 className={styles.sectionTitle}>Numbering</h3>
        <div className={styles.formGrid}>
          <Field
            id="rn-prefix"
            label="Number starts with"
            hint="Notes are numbered like RN-2026-0001."
          >
            <input value={prefix} onChange={(e) => setPrefix(e.target.value)} maxLength={10} />
          </Field>
        </div>
        <div>
          <Button
            variant="secondary"
            loading={command.busy}
            disabled={prefix === settings.numberPrefix}
            onClick={savePrefix}
          >
            Save numbering
          </Button>
        </div>
      </section>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.row ? 'Edit person' : 'Add a person who signs'}
        footer={
          <>
            <Button variant="quiet" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              loading={command.busy}
              onClick={() => submitSignatory({ preventDefault() {} } as FormEvent)}
            >
              Save
            </Button>
          </>
        }
      >
        <form onSubmit={submitSignatory} noValidate className={styles.page}>
          <Field id="sg-name" label="Name" required>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field id="sg-title" label="Job title" optional>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          </Field>
          <div className={styles.pictureBox}>
            {shownSignature ? (
              // eslint-disable-next-line @next/next/no-img-element -- a small stored picture, shown as is
              <img src={dataUrl(shownSignature)} alt="The stored signature" />
            ) : (
              <span className={styles.muted}>No signature stored. This person signs by hand.</span>
            )}
          </div>
          <input
            ref={signatureInput}
            type="file"
            accept={PICTURE_ACCEPT}
            hidden
            onChange={async (e) => {
              const jpeg = await pick(e.target.files?.[0], 'signature');
              if (jpeg) setSignature(jpeg);
              e.target.value = '';
            }}
          />
          <div className={styles.actions}>
            <Button variant="secondary" onClick={() => signatureInput.current?.click()}>
              {shownSignature ? 'Replace the signature' : 'Add a signature picture'}
            </Button>
            {shownSignature ? (
              <Button variant="quiet" onClick={() => setSignature(null)}>
                Remove the signature
              </Button>
            ) : null}
          </div>
          {editing?.row ? (
            <Field id="sg-status" label="Use on new notes">
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={[
                  { value: 'ACTIVE', label: 'In use' },
                  { value: 'INACTIVE', label: 'Not in use any more' },
                ]}
              />
            </Field>
          ) : null}
          <p className={styles.muted} style={{ margin: 0 }}>
            Saving a signature picture is you allowing it to be put on release notes.
          </p>
          {pictureError ? <ErrorState title="Picture" message={pictureError} /> : null}
          {command.error ? (
            <ErrorState title="That did not go through" message={command.error} />
          ) : null}
        </form>
      </Modal>
      {command.stepUp}
    </div>
  );
}
