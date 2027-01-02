'use client';

import { useState } from 'react';
import { OTHER_VALUE, SelectWithOther } from '@/design-system/forms';
import { Field } from '@/design-system/primitives';

/**
 * Who owns the truck: one of the saved transporters, or a name typed in. The name itself is what
 * is kept on the truck and the note. With no transporters saved yet it is just a text box.
 */
export function TransporterField({
  id,
  transporters,
  value,
  onChange,
}: {
  id: string;
  transporters: readonly string[];
  value: string;
  onChange: (value: string) => void;
}) {
  const saved = transporters.find((name) => name.toLowerCase() === value.trim().toLowerCase());
  const [someoneElse, setSomeoneElse] = useState(false);
  const typing = someoneElse || (value.trim() !== '' && !saved);

  return (
    <Field id={id} label="Transporter" optional>
      {transporters.length === 0 ? (
        <input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          maxLength={120}
          autoComplete="off"
        />
      ) : (
        <SelectWithOther
          id={id}
          options={[
            { value: '', label: 'Not given' },
            ...transporters.map((name) => ({ value: name, label: name })),
          ]}
          choice={typing ? OTHER_VALUE : (saved ?? '')}
          onChoice={(choice) => {
            setSomeoneElse(choice === OTHER_VALUE);
            onChange(choice === OTHER_VALUE ? '' : choice);
          }}
          otherLabel="Someone else"
          detailLabel="Transporter's name"
          detail={value}
          onDetail={(name) => {
            // Stays a text box even if what is typed happens to spell a saved name.
            setSomeoneElse(true);
            onChange(name);
          }}
          detailMaxLength={120}
        />
      )}
    </Field>
  );
}
