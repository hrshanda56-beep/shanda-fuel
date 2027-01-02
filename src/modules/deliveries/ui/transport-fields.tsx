'use client';

import { Field } from '@/design-system/primitives';
import { WizardPair } from '@/design-system/wizard';
import {
  chargeText,
  checkRate,
  checkShorts,
  transportCharge,
  transportPayable,
} from '../transport';

/** "Transport charge: 1,995.00" and, with shorts, what is left to pay. Null without a charge. */
export function transportSummary(
  received: string | null,
  rate: string,
  shorts: string,
): string | null {
  const charge = transportCharge(received, rate);
  if (!charge) {
    // A price agreed before the fuel arrives is still worth showing back.
    if (received?.trim() || !rate.trim() || checkRate(rate)) return null;
    return shorts.trim() && !checkShorts(shorts)
      ? `${rate.trim()} a litre, less shorts ${chargeText(shorts.trim())}, once the litres arrive`
      : `${rate.trim()} a litre, once the litres arrive`;
  }
  const payable = transportPayable(charge, shorts);
  return payable && payable !== charge
    ? `${chargeText(charge)}, less shorts ${chargeText(shorts.trim())}, to pay ${chargeText(payable)}`
    : chargeText(charge);
}

/**
 * What the transporter is paid: a price per litre typed in at the time, on the litres received,
 * less any shorts or losses written in by hand. All optional. Shows the sum as soon as it can.
 */
export function TransportFields({
  id,
  rate,
  onRate,
  shorts,
  onShorts,
  received,
  error,
  shortsError,
}: {
  id: string;
  rate: string;
  onRate: (value: string) => void;
  shorts: string;
  onShorts: (value: string) => void;
  received: string | null;
  error?: string;
  shortsError?: string;
}) {
  const summary = transportSummary(received, rate, shorts);
  return (
    <>
      <WizardPair>
        <Field
          id={`${id}-rate`}
          label="Transport price per litre"
          hint="Paid on the litres received."
          error={error}
          optional
        >
          <input
            id={`${id}-rate`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="e.g. 0.05"
            value={rate}
            onChange={(event) => onRate(event.target.value)}
          />
        </Field>
        <Field
          id={`${id}-shorts`}
          label="Shorts / losses"
          hint="Amount taken off the transport bill."
          error={shortsError}
          optional
        >
          <input
            id={`${id}-shorts`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="e.g. 150"
            value={shorts}
            onChange={(event) => onShorts(event.target.value)}
          />
        </Field>
      </WizardPair>
      {summary ? <p role="status">{`Transport charge: ${summary}`}</p> : null}
    </>
  );
}
