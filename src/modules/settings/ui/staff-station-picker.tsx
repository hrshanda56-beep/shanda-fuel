'use client';

import { FieldError } from '@/design-system/primitives';
import { WizardChoice, WizardChoices } from '@/design-system/wizard';
import styles from './settings-workspace.module.css';

type PickerStation = { id: string; name: string; code: string; setup?: boolean };

/**
 * "Which stations?" as the same big, tappable cards the rest of the guided flows use, instead of a
 * bare list of tick boxes. Used by both the invitation and the change-access guides, so the two
 * cannot drift apart. The wrapper keeps the id the guides focus when nothing is picked.
 */
export function StaffStationPicker({
  stations,
  selected,
  onToggle,
  error,
}: {
  stations: readonly PickerStation[];
  selected: readonly string[];
  onToggle: (stationId: string) => void;
  error?: string | undefined;
}) {
  return (
    <div
      id="inv-stations"
      tabIndex={-1}
      className={styles.stationPicker}
      aria-invalid={error ? true : undefined}
    >
      {stations.length ? (
        <WizardChoices label="Stations" multiple>
          {stations.map((station) => (
            <WizardChoice
              key={station.id}
              id={`inv-station-${station.id}`}
              multiple
              checked={selected.includes(station.id)}
              onPick={() => onToggle(station.id)}
              detail={
                <>
                  <span className={styles.stationCode}>{station.code}</span>
                  {station.setup ? <span> · Setting up</span> : null}
                </>
              }
            >
              {station.name}
            </WizardChoice>
          ))}
        </WizardChoices>
      ) : (
        <p className={styles.note}>Choose a company to see its stations.</p>
      )}
      <FieldError error={error} />
    </div>
  );
}
