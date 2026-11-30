'use client';

import { useState } from 'react';
import { Button, StatusBadge } from '@/design-system/primitives';
import { CardEmpty, CardRow, CardRows, SectionCard } from '@/design-system/section-card';
import { useReleaseNoteCommand } from './use-release-note-command';
import type { ReleaseNoteDriverRow, ReleaseNoteRegister, ReleaseNoteTruckRow } from '../queries';
import { DriverWizard, TruckWizard } from './entry-wizards';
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
  const scope = { tenantId, legalEntityId };

  function open(next: Editing) {
    command.setError(null);
    setEditing(next);
  }

  function saved(message: string) {
    setEditing(null);
    onChanged(message);
  }

  if (editing?.kind === 'truck') {
    return (
      <div className={styles.page}>
        <TruckWizard
          row={editing.row}
          command={command}
          scope={scope}
          onCancel={() => setEditing(null)}
          onSaved={saved}
        />
        {command.stepUp}
      </div>
    );
  }
  if (editing?.kind === 'driver') {
    return (
      <div className={styles.page}>
        <DriverWizard
          row={editing.row}
          command={command}
          scope={scope}
          onCancel={() => setEditing(null)}
          onSaved={saved}
        />
        {command.stepUp}
      </div>
    );
  }

  return (
    <div className={`${styles.page} ${styles.twoUp}`}>
      <SectionCard
        id="rn-trucks"
        title="Trucks"
        note="Trucks you type on a release note are saved here automatically."
        action={
          canManage ? (
            <Button onClick={() => open({ kind: 'truck', row: null })}>Add truck</Button>
          ) : null
        }
      >
        {register.trucks.length === 0 ? (
          <CardEmpty>No trucks saved yet.</CardEmpty>
        ) : (
          <CardRows label="Trucks">
            {register.trucks.map((truck) => (
              <CardRow
                key={truck.truckId}
                title={`${truck.truckReg}${truck.trailerReg ? ` + ${truck.trailerReg}` : ''}`}
                badge={
                  truck.status === 'INACTIVE' ? (
                    <StatusBadge tone="pending">Not in use</StatusBadge>
                  ) : null
                }
                detail={truck.transporterName ?? 'No transporter'}
                aside={
                  canManage ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => open({ kind: 'truck', row: truck })}
                    >
                      Edit
                    </Button>
                  ) : null
                }
              />
            ))}
          </CardRows>
        )}
      </SectionCard>

      <SectionCard
        id="rn-drivers"
        title="Drivers"
        note="Drivers you type on a release note are saved here automatically."
        action={
          canManage ? (
            <Button onClick={() => open({ kind: 'driver', row: null })}>Add driver</Button>
          ) : null
        }
      >
        {register.drivers.length === 0 ? (
          <CardEmpty>No drivers saved yet.</CardEmpty>
        ) : (
          <CardRows label="Drivers">
            {register.drivers.map((driver) => (
              <CardRow
                key={driver.driverId}
                title={driver.fullName}
                badge={
                  driver.status === 'INACTIVE' ? (
                    <StatusBadge tone="pending">Not in use</StatusBadge>
                  ) : null
                }
                detail={[driver.idNumber, driver.phone].filter(Boolean).join(' · ') || 'No details'}
                aside={
                  canManage ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => open({ kind: 'driver', row: driver })}
                    >
                      Edit
                    </Button>
                  ) : null
                }
              />
            ))}
          </CardRows>
        )}
      </SectionCard>

      {command.stepUp}
    </div>
  );
}
