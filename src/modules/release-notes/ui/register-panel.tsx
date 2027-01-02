'use client';

import { useState } from 'react';
import { Button, StatusBadge } from '@/design-system/primitives';
import { useReleaseNoteCommand } from './use-release-note-command';
import type {
  ReleaseNoteDepotRow,
  ReleaseNoteDriverRow,
  ReleaseNoteRegister,
  ReleaseNoteTruckRow,
} from '../queries';
import { DepotWizard, DriverWizard, TruckWizard } from './entry-wizards';
import { PanelCard, PanelEmpty, PanelRow, PanelRows, initials } from './panel-parts';
import styles from './release-notes.module.css';

type Editing =
  | { kind: 'truck'; row: ReleaseNoteTruckRow | null }
  | { kind: 'driver'; row: ReleaseNoteDriverRow | null }
  | { kind: 'depot'; row: ReleaseNoteDepotRow | null }
  | null;

/**
 * The saved depots, trucks and drivers a release note picks from. They are also added automatically when a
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
          transporters={register.transporters}
          command={command}
          scope={scope}
          onCancel={() => setEditing(null)}
          onSaved={saved}
        />
        {command.stepUp}
      </div>
    );
  }
  if (editing?.kind === 'depot') {
    return (
      <div className={styles.page}>
        <DepotWizard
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

  const missingStarters = ['Msasa', 'Feruka'].some(
    (name) => !register.depots.some((d) => d.name.trim().toLowerCase() === name.toLowerCase()),
  );

  const notInUse = <StatusBadge tone="pending">Not in use</StatusBadge>;
  const editButton = (label: string, onClick: () => void) =>
    canManage ? (
      <Button variant="secondary" size="sm" aria-label={label} onClick={onClick}>
        Edit
      </Button>
    ) : null;

  return (
    <div className={styles.registerGrid}>
      <PanelCard
        id="rn-depots"
        title="Depots"
        count={register.depots.length}
        note="Where a note can be released from. Depots typed on a note can be saved here too."
        action={
          canManage ? (
            <div className={styles.actions}>
              {missingStarters ? (
                <Button
                  variant="secondary"
                  loading={command.busy}
                  onClick={() =>
                    void command.send({ commandType: 'SeedReleaseNoteDepots', ...scope }, () =>
                      onChanged('Msasa and Feruka added.'),
                    )
                  }
                >
                  Add Msasa and Feruka
                </Button>
              ) : null}
              <Button onClick={() => open({ kind: 'depot', row: null })}>Add depot</Button>
            </div>
          ) : null
        }
      >
        {register.depots.length === 0 ? (
          <PanelEmpty icon="factory">No depots saved yet.</PanelEmpty>
        ) : (
          <PanelRows label="Depots">
            {register.depots.map((depot) => (
              <PanelRow
                key={depot.depotId}
                icon="factory"
                title={depot.name}
                muted={depot.status === 'INACTIVE'}
                badge={depot.status === 'INACTIVE' ? notInUse : null}
                aside={editButton(`Edit ${depot.name}`, () => open({ kind: 'depot', row: depot }))}
              />
            ))}
          </PanelRows>
        )}
      </PanelCard>

      <PanelCard
        id="rn-trucks"
        title="Trucks"
        count={register.trucks.length}
        note="Trucks typed on a release note are saved here automatically."
        action={
          canManage ? (
            <Button onClick={() => open({ kind: 'truck', row: null })}>Add truck</Button>
          ) : null
        }
      >
        {register.trucks.length === 0 ? (
          <PanelEmpty icon="truck">No trucks saved yet.</PanelEmpty>
        ) : (
          <PanelRows label="Trucks">
            {register.trucks.map((truck) => {
              const reg = `${truck.truckReg}${truck.trailerReg ? ` + ${truck.trailerReg}` : ''}`;
              return (
                <PanelRow
                  key={truck.truckId}
                  icon="truck"
                  plate
                  title={reg}
                  muted={truck.status === 'INACTIVE'}
                  badge={truck.status === 'INACTIVE' ? notInUse : null}
                  details={[truck.transporterName ?? 'No transporter']}
                  aside={editButton(`Edit ${reg}`, () => open({ kind: 'truck', row: truck }))}
                />
              );
            })}
          </PanelRows>
        )}
      </PanelCard>

      <PanelCard
        id="rn-drivers"
        title="Drivers"
        count={register.drivers.length}
        note="Drivers typed on a release note are saved here automatically."
        action={
          canManage ? (
            <Button onClick={() => open({ kind: 'driver', row: null })}>Add driver</Button>
          ) : null
        }
      >
        {register.drivers.length === 0 ? (
          <PanelEmpty icon="person">No drivers saved yet.</PanelEmpty>
        ) : (
          <PanelRows label="Drivers">
            {register.drivers.map((driver) => (
              <PanelRow
                key={driver.driverId}
                mark={initials(driver.fullName)}
                title={driver.fullName}
                muted={driver.status === 'INACTIVE'}
                badge={driver.status === 'INACTIVE' ? notInUse : null}
                details={
                  [driver.idNumber, driver.phone].some(Boolean)
                    ? [driver.idNumber, driver.phone]
                    : ['No details']
                }
                aside={editButton(`Edit ${driver.fullName}`, () =>
                  open({ kind: 'driver', row: driver }),
                )}
              />
            ))}
          </PanelRows>
        )}
      </PanelCard>

      {command.stepUp}
    </div>
  );
}
