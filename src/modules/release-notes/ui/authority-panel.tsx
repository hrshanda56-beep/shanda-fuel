'use client';

import { useRef, useState } from 'react';
import { Button, ErrorState, Field, StatusBadge } from '@/design-system/primitives';
import { Icon } from '@/design-system/icons';
import { CardEmpty, SectionCard } from '@/design-system/section-card';
import { friendlyDate } from '../../sales-documents/format';
import { useReleaseNoteCommand } from './use-release-note-command';
import { PICTURE_ACCEPT, isPictureFileType, makePictureJpeg } from '../picture-image';
import type { ReleaseNoteRegister, ReleaseNoteSignatoryRow } from '../queries';
import { MAX_BOARD_MEMBERS } from '../contracts';
import { SignerWizard } from './entry-wizards';
import { PanelCard, PanelEmpty, PanelRow, PanelRows, initials } from './panel-parts';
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
  const [signatoryOverrides, setSignatoryOverrides] = useState<
    Record<string, ReleaseNoteSignatoryRow>
  >({});
  const [prefix, setPrefix] = useState(settings.numberPrefix);
  const [attention, setAttention] = useState(settings.defaultAttention ?? '');
  type BoardDraft = { key: number; name: string; role: string; email: string };
  const [board, setBoard] = useState<BoardDraft[]>(
    settings.boardMembers.map((member, at) => ({
      key: at,
      name: member.name,
      role: member.role ?? '',
      email: member.email ?? '',
    })),
  );
  const [nextBoardKey, setNextBoardKey] = useState(settings.boardMembers.length);
  const boardChanged =
    JSON.stringify(board.map(({ name, role, email }) => ({ name, role, email }))) !==
    JSON.stringify(
      settings.boardMembers.map((m) => ({
        name: m.name,
        role: m.role ?? '',
        email: m.email ?? '',
      })),
    );
  const setMember = (key: number, change: Partial<BoardDraft>) =>
    setBoard((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));

  const serverSignatoryIds = new Set(register.signatories.map((person) => person.signatoryId));
  const signatories = [
    ...register.signatories.map((person) => signatoryOverrides[person.signatoryId] ?? person),
    ...Object.values(signatoryOverrides).filter(
      (person) => !serverSignatoryIds.has(person.signatoryId),
    ),
  ].sort((left, right) => left.fullName.localeCompare(right.fullName));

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

  function saveAttention() {
    void command.send(
      {
        commandType: 'SaveReleaseNoteSettings',
        ...scope,
        ...(settings.version !== null ? { expectedVersion: settings.version } : {}),
        numberPrefix: settings.numberPrefix,
        defaultAttention: attention,
      },
      () => onChanged('The attention line is saved. New notes start with it.'),
    );
  }

  function saveBoard() {
    void command.send(
      {
        commandType: 'SaveReleaseNoteSettings',
        ...scope,
        ...(settings.version !== null ? { expectedVersion: settings.version } : {}),
        numberPrefix: settings.numberPrefix,
        boardMembers: board
          .filter((member) => member.name.trim())
          .map(({ name, role, email }) => ({ name, role, email })),
      },
      () => onChanged('Board members saved. Notes issued from now on print them.'),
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
          logins={register.logins}
          onCancel={() => setEditing(null)}
          onSaved={(message, saved) => {
            setEditing(null);
            if (saved) {
              setSignatoryOverrides((current) => ({ ...current, [saved.signatoryId]: saved }));
            }
            onChanged(message);
          }}
        />
        {command.stepUp}
      </div>
    );
  }

  return (
    <div className={styles.page}>
      {command.error ? (
        <ErrorState title="That did not go through" message={command.error} />
      ) : null}
      {pictureError ? <ErrorState title="Picture" message={pictureError} /> : null}

      <PanelCard
        id="rn-stamp"
        title="Company stamp"
        note={
          settings.stampAllowedAt
            ? `Allowed on ${friendlyDate(settings.stampAllowedAt.slice(0, 10))}.`
            : 'Printed on issued release notes once you add it.'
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
        ) : (
          <PanelEmpty icon="scan">
            No stamp yet. Add a clear picture of it on white paper.
          </PanelEmpty>
        )}
      </PanelCard>

      <PanelCard
        id="rn-signers"
        title="People who sign"
        count={signatories.length}
        note="Pick one on a note to put their signature on it."
        action={<Button onClick={() => openSignatory(null)}>Add person</Button>}
      >
        {signatories.length === 0 ? (
          <PanelEmpty icon="person">Nobody yet. Notes can be signed by hand.</PanelEmpty>
        ) : (
          <PanelRows label="People who sign">
            {signatories.map((person) => (
              <PanelRow
                key={person.signatoryId}
                mark={initials(person.fullName)}
                title={person.fullName}
                muted={person.status === 'INACTIVE'}
                badge={
                  person.status === 'INACTIVE' ? (
                    <StatusBadge tone="pending">Not in use</StatusBadge>
                  ) : null
                }
                details={[
                  person.jobTitle ?? 'No title',
                  person.contactNumber ?? 'No phone',
                  person.hasSignature ? 'Signature stored' : 'Signs by hand',
                  person.membershipId
                    ? (register.logins.find((l) => l.membershipId === person.membershipId)?.name ??
                      'Login linked')
                    : 'No login linked',
                ]}
                aside={
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={`Edit ${person.fullName}`}
                    onClick={() => openSignatory(person)}
                  >
                    Edit
                  </Button>
                }
              />
            ))}
          </PanelRows>
        )}
      </PanelCard>

      <details className={styles.more}>
        <summary>
          <span>More settings</span>
          <Icon name="chevron-down" />
        </summary>
        <div className={styles.moreBody}>
          <SectionCard
            id="rn-numbering"
            className={styles.panel}
            title="Numbering"
            note={`Next note: ${prefix.trim() || 'RN'}-${new Date().getFullYear()}-0001`}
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
          </SectionCard>

          <SectionCard
            id="rn-attention"
            className={styles.panel}
            title="Attention line"
            note="Printed under the depot. Editable on each note."
            action={
              <Button
                loading={command.busy}
                disabled={attention.trim() === (settings.defaultAttention ?? '')}
                onClick={saveAttention}
              >
                Save attention line
              </Button>
            }
          >
            <div className={styles.formGrid}>
              <Field id="rn-default-attn" label="Attention" optional>
                <input
                  value={attention}
                  onChange={(e) => setAttention(e.target.value)}
                  maxLength={200}
                  placeholder="NOIC Depot Manager"
                  autoComplete="off"
                />
              </Field>
            </div>
          </SectionCard>

          <SectionCard
            id="rn-board"
            className={styles.panel}
            title="Board members"
            note="Printed at the foot of the letterhead. A note keeps the list it was issued with."
            action={
              <>
                {board.length < MAX_BOARD_MEMBERS ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setBoard((list) => [
                        ...list,
                        { key: nextBoardKey, name: '', role: '', email: '' },
                      ]);
                      setNextBoardKey((key) => key + 1);
                    }}
                  >
                    Add member
                  </Button>
                ) : null}
                <Button loading={command.busy} disabled={!boardChanged} onClick={saveBoard}>
                  Save board members
                </Button>
              </>
            }
          >
            {board.length === 0 ? (
              <CardEmpty>None yet.</CardEmpty>
            ) : (
              board.map((member, at) => (
                <div key={member.key} className={styles.formGrid}>
                  <Field id={`rn-board-name-${member.key}`} label={`Member ${at + 1} name`}>
                    <input
                      value={member.name}
                      onChange={(e) => setMember(member.key, { name: e.target.value })}
                      maxLength={120}
                      autoComplete="off"
                    />
                  </Field>
                  <Field id={`rn-board-role-${member.key}`} label="Role" optional>
                    <input
                      value={member.role}
                      onChange={(e) => setMember(member.key, { role: e.target.value })}
                      maxLength={120}
                      autoComplete="off"
                    />
                  </Field>
                  <Field id={`rn-board-email-${member.key}`} label="Email" optional>
                    <input
                      type="email"
                      value={member.email}
                      onChange={(e) => setMember(member.key, { email: e.target.value })}
                      maxLength={200}
                      autoComplete="off"
                    />
                  </Field>
                  <div>
                    <Button
                      variant="quiet"
                      size="sm"
                      onClick={() =>
                        setBoard((list) => list.filter((item) => item.key !== member.key))
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))
            )}
          </SectionCard>
        </div>
      </details>

      {command.stepUp}
    </div>
  );
}
