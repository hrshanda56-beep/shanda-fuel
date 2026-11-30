'use client';

import { useRef, useState } from 'react';
import { Button, ErrorState, Field, StatusBadge } from '@/design-system/primitives';
import { CardEmpty, CardRow, CardRows, SectionCard } from '@/design-system/section-card';
import { friendlyDate } from '../../sales-documents/format';
import { useReleaseNoteCommand } from './use-release-note-command';
import { PICTURE_ACCEPT, isPictureFileType, makePictureJpeg } from '../picture-image';
import type { ReleaseNoteRegister, ReleaseNoteSignatoryRow } from '../queries';
import { SignerWizard } from './entry-wizards';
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
  const [pictureError, setPictureError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ row: ReleaseNoteSignatoryRow | null } | null>(null);
  const [prefix, setPrefix] = useState(settings.numberPrefix);

  async function pick(file: File | undefined): Promise<string | null> {
    setPictureError(null);
    if (!file) return null;
    if (!isPictureFileType(file.type)) {
      setPictureError('Choose a PNG, JPEG or SVG picture.');
      return null;
    }
    try {
      return await makePictureJpeg(file, 'stamp');
    } catch {
      setPictureError('That picture could not be used. Try a smaller or clearer one.');
      return null;
    }
  }

  async function onStamp(file: File | undefined) {
    const jpeg = await pick(file);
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
    command.setError(null);
    setEditing({ row });
  }

  if (editing) {
    return (
      <div className={styles.page}>
        <SignerWizard
          row={editing.row}
          command={command}
          scope={scope}
          onCancel={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            onChanged(message);
          }}
        />
        {command.stepUp}
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <p className={styles.intro} role="note">
        Only you, the owner, can change these. Every use is recorded.
      </p>
      {command.error ? (
        <ErrorState title="That did not go through" message={command.error} />
      ) : null}
      {pictureError ? <ErrorState title="Picture" message={pictureError} /> : null}

      <SectionCard
        id="rn-stamp"
        title="Company stamp"
        note={
          settings.stampAllowedAt
            ? `Allowed by you on ${friendlyDate(settings.stampAllowedAt.slice(0, 10))}.`
            : 'Not added yet. Add it once and choose which release notes to stamp.'
        }
        action={
          <>
            <input
              ref={stampInput}
              type="file"
              accept={PICTURE_ACCEPT}
              hidden
              onChange={(e) => void onStamp(e.target.files?.[0])}
            />
            {settings.hasStamp ? (
              <Button variant="secondary" onClick={removeStamp}>
                Remove
              </Button>
            ) : null}
            <Button
              variant={settings.hasStamp ? 'secondary' : 'primary'}
              loading={command.busy}
              onClick={() => stampInput.current?.click()}
            >
              {settings.hasStamp ? 'Replace stamp' : 'Add stamp'}
            </Button>
          </>
        }
      >
        {settings.stampJpegBase64 ? (
          <div className={styles.stampThumb}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a small stored picture, shown as is */}
            <img src={dataUrl(settings.stampJpegBase64)} alt="The company stamp" />
          </div>
        ) : null}
      </SectionCard>

      <div className={styles.twoUp}>
        <SectionCard
          id="rn-signers"
          title="People who sign"
          note="Choose one of them on a release note to have their signature put on it."
          action={<Button onClick={() => openSignatory(null)}>Add person</Button>}
        >
          {register.signatories.length === 0 ? (
            <CardEmpty>Nobody yet. Notes can still be signed by hand.</CardEmpty>
          ) : (
            <CardRows label="People who sign">
              {register.signatories.map((person) => (
                <CardRow
                  key={person.signatoryId}
                  title={person.fullName}
                  badge={
                    person.status === 'INACTIVE' ? (
                      <StatusBadge tone="pending">Not in use</StatusBadge>
                    ) : null
                  }
                  detail={`${person.jobTitle ?? 'No title'} · ${
                    person.hasSignature ? 'Signature stored' : 'No signature stored (signs by hand)'
                  }`}
                  aside={
                    <Button variant="secondary" size="sm" onClick={() => openSignatory(person)}>
                      Edit
                    </Button>
                  }
                />
              ))}
            </CardRows>
          )}
        </SectionCard>

        <SectionCard
          id="rn-numbering"
          title="Numbering"
          note="Notes are numbered like RN-2026-0001."
          action={
            <Button
              loading={command.busy}
              disabled={prefix === settings.numberPrefix}
              onClick={savePrefix}
            >
              Save numbering
            </Button>
          }
        >
          <div className={styles.formGrid}>
            <Field id="rn-prefix" label="Number starts with">
              <input value={prefix} onChange={(e) => setPrefix(e.target.value)} maxLength={10} />
            </Field>
          </div>
          <p className={styles.numberPreview}>
            Your next note:{' '}
            <strong>{`${prefix.trim() || 'RN'}-${new Date().getFullYear()}-0001`}</strong>
          </p>
        </SectionCard>
      </div>

      {command.stepUp}
    </div>
  );
}
