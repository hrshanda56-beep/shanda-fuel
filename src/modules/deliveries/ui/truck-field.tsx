'use client';

import { useState } from 'react';
import { OTHER_VALUE, SelectWithOther } from '@/design-system/forms';
import { Field } from '@/design-system/primitives';

export type SavedTruck = Readonly<{ registration: string; transporterName: string | null }>;

/**
 * The trucks of the chosen transporter. When none is saved under that name (or no transporter is
 * chosen) every saved truck is offered with its owner, so a differently spelled owner never hides
 * a truck.
 */
export function trucksToOffer(trucks: readonly SavedTruck[], carrier: string) {
  const name = carrier.trim().toLowerCase();
  const owned = name
    ? trucks.filter((truck) => truck.transporterName?.trim().toLowerCase() === name)
    : [];
  return owned.length > 0
    ? owned.map((truck) => ({ value: truck.registration, label: truck.registration }))
    : trucks.map((truck) => ({
        value: truck.registration,
        label: truck.transporterName
          ? `${truck.registration} · ${truck.transporterName}`
          : truck.registration,
      }));
}

/** A saved truck, or a registration typed in. With no trucks saved it is just a text box. */
export function TruckField({
  id,
  trucks,
  carrier,
  value,
  onChange,
}: {
  id: string;
  trucks: readonly SavedTruck[];
  carrier: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const options = trucksToOffer(trucks, carrier);
  const saved = options.find((option) => option.value === value);
  const [another, setAnother] = useState(false);
  const typing = another || (value !== '' && !saved);

  return (
    <Field id={id} label="Truck registration" optional>
      {trucks.length === 0 ? (
        <input
          id={id}
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          maxLength={80}
        />
      ) : (
        <SelectWithOther
          id={id}
          options={[{ value: '', label: 'Not given' }, ...options]}
          choice={typing ? OTHER_VALUE : value}
          onChoice={(choice) => {
            setAnother(choice === OTHER_VALUE);
            onChange(choice === OTHER_VALUE ? '' : choice);
          }}
          otherLabel="Another truck"
          detailLabel="Registration"
          detail={value}
          onDetail={(registration) => {
            setAnother(true);
            onChange(registration);
          }}
          detailMaxLength={80}
        />
      )}
    </Field>
  );
}
