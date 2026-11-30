'use client';

import { useState, type FormEvent } from 'react';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  StatusBadge,
} from '@/design-system/primitives';
import { Select } from '@/design-system/forms';
import { Modal } from '@/design-system/modal';
import { useReleaseNoteCommand } from './use-release-note-command';
import type { ReleaseNoteDriverRow, ReleaseNoteRegister, ReleaseNoteTruckRow } from '../queries';
import styles from './release-notes.module.css';

type Editing =
  | { kind: 'truck'; row: ReleaseNoteTruckRow | null }
  | { kind: 'driver'; row: ReleaseNoteDriverRow | null }
  | null;

/**
 * The saved trucks and drivers a release note picks from. They are also added automatically when a
 * new truck or driver is typed on a note; this is where they are tidied up or stopped being used.
 */
export function RegisterPanel({
  tenantId,
  legalEntityId,
  register,
  canManage,
  onChanged,
}: {
  tenantId: string;
  legalEntityId: string;
  register: ReleaseNoteRegister;
  canManage: boolean;
  onChanged: (message: string) => void;
}) {
  const command = useReleaseNoteCommand(tenantId);
  const [editing, setEditing] = useState<Editing>(null);
  const [text, setText] = useState({ a: '', b: '', c: '', status: 'ACTIVE' });
  const field = (key: 'a' | 'b' | 'c') => ({
    value: text[key],
    onChange: (event: { target: { value: string } }) =>
      setText((old) => ({ ...old, [key]: event.target.value })),
  });

  function open(next: Editing) {
    if (next?.kind === 'truck') {
      const row = next.row;
      setText({
        a: row?.truckReg ?? '',
        b: row?.trailerReg ?? '',
        c: row?.transporterName ?? '',
        status: row?.status ?? 'ACTIVE',
      });
    } else if (next?.kind === 'driver') {
      const row = next.row;
      setText({
        a: row?.fullName ?? '',
        b: row?.idNumber ?? '',
        c: row?.phone ?? '',
        status: row?.status ?? 'ACTIVE',
      });
    }
    command.setError(null);
    setEditing(next);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!editing || !text.a.trim()) {
      command.setError(
        editing?.kind === 'truck' ? 'Type the truck registration.' : 'Type the driver name.',
      );
      return;
    }
    const scope = { tenantId, legalEntityId };
    const body =
      editing.kind === 'truck'
        ? {
            commandType: 'SaveReleaseNoteTruck',
            ...scope,
            ...(editing.row
              ? { truckId: editing.row.truckId, expectedVersion: editing.row.version }
              : {}),
            truckReg: text.a,
            trailerReg: text.b,
            transporterName: text.c,
            status: text.status,
          }
        : {
            commandType: 'SaveReleaseNoteDriver',
            ...scope,
            ...(editing.row
              ? { driverId: editing.row.driverId, expectedVersion: editing.row.version }
              : {}),
            fullName: text.a,
            idNumber: text.b,
            phone: text.c,
            status: text.status,
          };
    const message = editing.kind === 'truck' ? 'Truck saved.' : 'Driver saved.';
    void command.send(body, () => {
      setEditing(null);
      onChanged(message);
    });
  }

  return (
    <div className={styles.page}>
      <section className={styles.card}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>Trucks</h3>
          {canManage ? (
            <Button variant="secondary" onClick={() => open({ kind: 'truck', row: null })}>
              Add a truck
            </Button>
          ) : null}
        </div>
        {register.trucks.length === 0 ? (
          <EmptyState
            title="No trucks saved yet"
            message="Trucks you type on a release note are saved here automatically."
          />
        ) : (
          <Card>
            {register.trucks.map((truck) => (
              <button
                key={truck.truckId}
                type="button"
                className={styles.row}
                disabled={!canManage}
                onClick={() => open({ kind: 'truck', row: truck })}
              >
                <span>
                  <span className={styles.rowTitle}>
                    {truck.truckReg}
                    {truck.trailerReg ? ` + ${truck.trailerReg}` : ''}
                  </span>
                  <span className={styles.rowMeta} style={{ display: 'block' }}>
                    {truck.transporterName ?? 'No transporter'}
                  </span>
                </span>
                {truck.status === 'INACTIVE' ? (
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
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>Drivers</h3>
          {canManage ? (
            <Button variant="secondary" onClick={() => open({ kind: 'driver', row: null })}>
              Add a driver
            </Button>
          ) : null}
        </div>
        {register.drivers.length === 0 ? (
          <EmptyState
            title="No drivers saved yet"
            message="Drivers you type on a release note are saved here automatically."
          />
        ) : (
          <Card>
            {register.drivers.map((driver) => (
              <button
                key={driver.driverId}
                type="button"
                className={styles.row}
                disabled={!canManage}
                onClick={() => open({ kind: 'driver', row: driver })}
              >
                <span>
                  <span className={styles.rowTitle}>{driver.fullName}</span>
                  <span className={styles.rowMeta} style={{ display: 'block' }}>
                    {[driver.idNumber, driver.phone].filter(Boolean).join(' · ') || 'No details'}
                  </span>
                </span>
                {driver.status === 'INACTIVE' ? (
                  <StatusBadge tone="pending">Not in use</StatusBadge>
                ) : (
                  <span />
                )}
              </button>
            ))}
          </Card>
        )}
      </section>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={
          editing?.kind === 'truck'
            ? editing.row
              ? 'Edit truck'
              : 'Add a truck'
            : editing?.row
              ? 'Edit driver'
              : 'Add a driver'
        }
        footer={
          <>
            <Button variant="quiet" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              loading={command.busy}
              onClick={() => submit({ preventDefault() {} } as FormEvent)}
            >
              Save
            </Button>
          </>
        }
      >
        <form onSubmit={submit} noValidate className={styles.page}>
          <Field
            id="rg-a"
            label={editing?.kind === 'truck' ? 'Truck registration' : 'Driver name'}
            required
          >
            <input {...field('a')} maxLength={editing?.kind === 'truck' ? 30 : 120} />
          </Field>
          <Field
            id="rg-b"
            label={editing?.kind === 'truck' ? 'Trailer registration' : 'ID number'}
            optional
          >
            <input {...field('b')} maxLength={editing?.kind === 'truck' ? 30 : 40} />
          </Field>
          <Field id="rg-c" label={editing?.kind === 'truck' ? 'Transporter' : 'Phone'} optional>
            <input {...field('c')} maxLength={editing?.kind === 'truck' ? 120 : 40} />
          </Field>
          {editing?.row ? (
            <Field id="rg-status" label="Use on new notes">
              <Select
                value={text.status}
                onChange={(e) => setText((old) => ({ ...old, status: e.target.value }))}
                options={[
                  { value: 'ACTIVE', label: 'In use' },
                  { value: 'INACTIVE', label: 'Not in use any more' },
                ]}
              />
            </Field>
          ) : null}
          {command.error ? (
            <ErrorState title="That did not go through" message={command.error} />
          ) : null}
        </form>
      </Modal>
      {command.stepUp}
    </div>
  );
}
