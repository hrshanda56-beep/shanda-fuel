'use client';

import { useState, type FormEvent } from 'react';
import { Button, ErrorState, Field, NumericInput } from '@/design-system/primitives';
import { Checkbox, Radio, Select } from '@/design-system/forms';
import { todayInBusinessTime } from '@/modules/expenses/ui/expense-format';
import { formatAmount } from '../../sales-documents/format';
import { useReleaseNoteCommand } from './use-release-note-command';
import { MAX_RELEASE_NOTE_LINES } from '../contracts';
import { totalQuantity } from '../domain';
import type {
  ReleaseNoteCapabilities,
  ReleaseNoteDetail,
  ReleaseNoteFuelOption,
  ReleaseNoteRegister,
} from '../queries';
import styles from './release-notes.module.css';

const QUANTITY = /^\d+(\.\d{1,3})?$/;
const NEW_VALUE = '__new__';

type Line = {
  key: number;
  productId: string;
  description: string;
  sOrdNumber: string;
  quantity: string;
  unitLabel: string;
};

let nextKey = 1;
const blankLine = (): Line => ({
  key: nextKey++,
  productId: '',
  description: '',
  sOrdNumber: '',
  quantity: '',
  unitLabel: 'Litres',
});

const unitText = (unit: 'LITRES' | 'KILOGRAMS'): string =>
  unit === 'KILOGRAMS' ? 'Kilograms' : 'Litres';

/** One page that makes (or edits) a release note. Saving always makes a draft; issuing is a separate step. */
export function NoteEditor({
  tenantId,
  legalEntityId,
  existing,
  register,
  fuels,
  customers,
  capabilities,
  onSaved,
  onCancel,
}: {
  tenantId: string;
  legalEntityId: string;
  existing: ReleaseNoteDetail | null;
  register: ReleaseNoteRegister;
  fuels: ReleaseNoteFuelOption[];
  customers: { customerId: string; name: string }[];
  capabilities: ReleaseNoteCapabilities;
  today: string;
  onSaved: (documentId: string) => void;
  onCancel: () => void;
}) {
  const command = useReleaseNoteCommand(tenantId);
  const trucks = register.trucks.filter((t) => t.status === 'ACTIVE');
  const drivers = register.drivers.filter((d) => d.status === 'ACTIVE');
  const signers = register.signatories.filter((s) => s.status === 'ACTIVE' && s.hasSignature);

  const [releaseOrderRef, setReleaseOrderRef] = useState(existing?.releaseOrderRef ?? '');
  const [issueDate, setIssueDate] = useState(existing?.issueDate ?? todayInBusinessTime());
  const [validUntil, setValidUntil] = useState(existing?.validUntil ?? '');
  const [customerId, setCustomerId] = useState(existing?.customerId ?? '');
  const [buyerName, setBuyerName] = useState(existing?.buyerName ?? '');
  const [buyerAddress, setBuyerAddress] = useState(existing?.buyerAddress ?? '');
  const [depotName, setDepotName] = useState(existing?.depotName ?? '');
  const [depotAttention, setDepotAttention] = useState(existing?.depotAttention ?? '');

  const [truckId, setTruckId] = useState(
    existing?.truckId && trucks.some((t) => t.truckId === existing.truckId)
      ? existing.truckId
      : NEW_VALUE,
  );
  const [truckReg, setTruckReg] = useState(existing?.truckReg ?? '');
  const [trailerReg, setTrailerReg] = useState(existing?.trailerReg ?? '');
  const [transporter, setTransporter] = useState(existing?.transporterName ?? '');
  const [rememberTruck, setRememberTruck] = useState(true);
  const [driverId, setDriverId] = useState(
    existing?.driverId && drivers.some((d) => d.driverId === existing.driverId)
      ? existing.driverId
      : NEW_VALUE,
  );
  const [driverName, setDriverName] = useState(existing?.driverName ?? '');
  const [driverIdNumber, setDriverIdNumber] = useState(existing?.driverIdNumber ?? '');
  const [driverPhone, setDriverPhone] = useState(existing?.driverPhone ?? '');
  const [rememberDriver, setRememberDriver] = useState(true);

  const [lines, setLines] = useState<Line[]>(
    existing
      ? existing.lines.map((line) => ({
          key: nextKey++,
          productId: line.productId ?? '',
          description: line.description,
          sOrdNumber: line.sOrdNumber,
          quantity: line.quantity.replace(/\.?0+$/, ''),
          unitLabel: line.unitLabel,
        }))
      : [blankLine()],
  );
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [signMode, setSignMode] = useState<'HAND' | 'STORED'>(existing?.signMode ?? 'HAND');
  const [signatoryId, setSignatoryId] = useState(existing?.signatoryId ?? '');
  const [applyStamp, setApplyStamp] = useState(existing?.applyStamp ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const savedTruck = truckId !== NEW_VALUE ? trucks.find((t) => t.truckId === truckId) : undefined;
  const savedDriver =
    driverId !== NEW_VALUE ? drivers.find((d) => d.driverId === driverId) : undefined;
  const quantities = lines.map((line) => line.quantity.trim()).filter((q) => QUANTITY.test(q));
  const total = quantities.length ? totalQuantity(quantities) : '0';

  const setLine = (key: number, change: Partial<Line>) =>
    setLines((list) => list.map((line) => (line.key === key ? { ...line, ...change } : line)));

  function pickFuel(key: number, productId: string) {
    const fuel = fuels.find((f) => f.productId === productId);
    setLine(
      key,
      fuel
        ? { productId, description: fuel.name, unitLabel: unitText(fuel.unit) }
        : { productId: '', description: '', unitLabel: 'Litres' },
    );
  }

  function pickCustomer(id: string) {
    setCustomerId(id);
    const customer = customers.find((c) => c.customerId === id);
    if (customer) setBuyerName(customer.name);
  }

  function validate(): Record<string, string> {
    const found: Record<string, string> = {};
    if (!buyerName.trim()) found.buyerName = 'Say who the fuel is released to.';
    if (!depotName.trim()) found.depotName = 'Say which depot this goes to.';
    if (!issueDate) found.issueDate = 'Choose the date.';
    if (validUntil && validUntil < issueDate) found.validUntil = 'This is before the note date.';
    const reg = savedTruck ? savedTruck.truckReg : truckReg.trim();
    if (!reg) found.truckReg = 'Choose a truck or type its registration.';
    const name = savedDriver ? savedDriver.fullName : driverName.trim();
    if (!name) found.driverName = 'Choose a driver or type the name.';
    lines.forEach((line) => {
      if (!line.description.trim()) found[`desc${line.key}`] = 'Say which product.';
      if (!line.sOrdNumber.trim()) found[`sord${line.key}`] = 'Add the S-ORD number.';
      if (!QUANTITY.test(line.quantity.trim()) || Number(line.quantity) <= 0)
        found[`qty${line.key}`] = 'Enter an amount above zero (up to 3 decimals).';
    });
    if (signMode === 'STORED' && !signatoryId) found.signatory = 'Choose who signs.';
    return found;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    void command.send(
      {
        commandType: 'SaveReleaseNoteDraft',
        tenantId,
        legalEntityId,
        ...(existing ? { documentId: existing.id, expectedVersion: existing.version } : {}),
        releaseOrderRef,
        customerId: customerId || null,
        buyerName,
        buyerAddress,
        depotName,
        depotAttention,
        issueDate,
        validUntil: validUntil || null,
        truckId: savedTruck ? savedTruck.truckId : null,
        truckReg: savedTruck ? savedTruck.truckReg : truckReg,
        trailerReg: savedTruck ? (savedTruck.trailerReg ?? '') : trailerReg,
        transporterName: savedTruck ? (savedTruck.transporterName ?? '') : transporter,
        driverId: savedDriver ? savedDriver.driverId : null,
        driverName: savedDriver ? savedDriver.fullName : driverName,
        driverIdNumber: savedDriver ? (savedDriver.idNumber ?? '') : driverIdNumber,
        driverPhone: savedDriver ? (savedDriver.phone ?? '') : driverPhone,
        rememberTruck,
        rememberDriver,
        notes,
        signMode,
        signatoryId: signMode === 'STORED' ? signatoryId : null,
        applyStamp,
        lines: lines.map((line) => ({
          productId: line.productId || null,
          description: line.description,
          sOrdNumber: line.sOrdNumber,
          quantity: line.quantity.trim(),
          unitLabel: line.unitLabel || 'Litres',
        })),
      },
      (result) => onSaved(String(result.documentId)),
    );
  }

  const canStamp = register.settings.hasStamp;

  return (
    <form onSubmit={submit} noValidate className={styles.page}>
      <h2 style={{ margin: 0 }}>{existing ? 'Edit release note' : 'New release note'}</h2>

      <section className={styles.card}>
        <h3 className={styles.sectionTitle}>The release</h3>
        <div className={styles.formGrid}>
          <Field
            id="rn-ref"
            label="Release order number"
            optional
            hint="The number on the order you were given, such as T-00545."
          >
            <input
              value={releaseOrderRef}
              onChange={(e) => setReleaseOrderRef(e.target.value)}
              maxLength={60}
            />
          </Field>
          <Field id="rn-date" label="Date" required error={errors.issueDate}>
            <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
          </Field>
          <Field id="rn-depot" label="Depot" required error={errors.depotName}>
            <input
              value={depotName}
              onChange={(e) => setDepotName(e.target.value)}
              maxLength={200}
            />
          </Field>
          <Field
            id="rn-attn"
            label="Attention"
            optional
            hint="The person at the depot, such as the Depot Manager."
          >
            <input
              value={depotAttention}
              onChange={(e) => setDepotAttention(e.target.value)}
              maxLength={200}
            />
          </Field>
          {customers.length > 0 ? (
            <Field id="rn-customer" label="Saved customer" optional>
              <Select
                value={customerId}
                onChange={(e) => pickCustomer(e.target.value)}
                options={[
                  { value: '', label: 'Not a saved customer' },
                  ...customers.map((c) => ({ value: c.customerId, label: c.name })),
                ]}
              />
            </Field>
          ) : null}
          <Field id="rn-buyer" label="Released to" required error={errors.buyerName}>
            <input
              value={buyerName}
              onChange={(e) => setBuyerName(e.target.value)}
              maxLength={200}
            />
          </Field>
          <Field id="rn-valid" label="Valid until" optional error={errors.validUntil}>
            <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
          </Field>
          <Field id="rn-address" label="Buyer address" optional>
            <input
              value={buyerAddress}
              onChange={(e) => setBuyerAddress(e.target.value)}
              maxLength={500}
            />
          </Field>
        </div>
      </section>

      <section className={styles.card}>
        <h3 className={styles.sectionTitle}>Fuel and S-ORD numbers</h3>
        {lines.map((line, index) => (
          <div key={line.key} className={styles.lineCard}>
            <div className={styles.formGrid}>
              <Field
                id={`rn-fuel-${line.key}`}
                label={`Product ${index + 1}`}
                required
                error={errors[`desc${line.key}`]}
              >
                {fuels.length > 0 ? (
                  <Select
                    value={line.productId}
                    onChange={(e) => pickFuel(line.key, e.target.value)}
                    options={[
                      { value: '', label: 'Another product (type it)' },
                      ...fuels.map((f) => ({ value: f.productId, label: f.name })),
                    ]}
                  />
                ) : (
                  <input
                    value={line.description}
                    onChange={(e) => setLine(line.key, { description: e.target.value })}
                    maxLength={300}
                  />
                )}
              </Field>
              {line.productId === '' && fuels.length > 0 ? (
                <Field id={`rn-desc-${line.key}`} label="Product name" required>
                  <input
                    value={line.description}
                    onChange={(e) => setLine(line.key, { description: e.target.value })}
                    maxLength={300}
                  />
                </Field>
              ) : null}
              <Field
                id={`rn-sord-${line.key}`}
                label="S-ORD number"
                required
                error={errors[`sord${line.key}`]}
              >
                <input
                  value={line.sOrdNumber}
                  onChange={(e) => setLine(line.key, { sOrdNumber: e.target.value })}
                  maxLength={40}
                />
              </Field>
              <NumericInput
                id={`rn-qty-${line.key}`}
                label="Quantity"
                required
                unit={line.unitLabel === 'Kilograms' ? 'kg' : 'L'}
                value={line.quantity}
                error={errors[`qty${line.key}`]}
                onChange={(e) => setLine(line.key, { quantity: e.target.value })}
              />
            </div>
            {lines.length > 1 ? (
              <div className={styles.lineFoot}>
                <span />
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() => setLines((list) => list.filter((l) => l.key !== line.key))}
                >
                  Remove
                </Button>
              </div>
            ) : null}
          </div>
        ))}
        {lines.length < MAX_RELEASE_NOTE_LINES ? (
          <div>
            <Button variant="secondary" onClick={() => setLines((list) => [...list, blankLine()])}>
              Add another product
            </Button>
          </div>
        ) : null}
        <div className={styles.totalRow}>
          <span>Total quantity</span>
          <span>{formatAmount(total, 3, 0)}</span>
        </div>
      </section>

      <section className={styles.card}>
        <h3 className={styles.sectionTitle}>Truck</h3>
        <Field id="rn-truck" label="Truck" required error={errors.truckReg}>
          <Select
            value={truckId}
            onChange={(e) => setTruckId(e.target.value)}
            options={[
              ...trucks.map((t) => ({
                value: t.truckId,
                label: `${t.truckReg}${t.trailerReg ? ` + ${t.trailerReg}` : ''}${t.transporterName ? ` · ${t.transporterName}` : ''}`,
              })),
              {
                value: NEW_VALUE,
                label: trucks.length ? 'A truck that is not saved yet' : 'Type the truck details',
              },
            ]}
          />
        </Field>
        {savedTruck ? null : (
          <>
            <div className={styles.formGrid3}>
              <Field id="rn-truck-reg" label="Truck registration" required error={errors.truckReg}>
                <input
                  value={truckReg}
                  onChange={(e) => setTruckReg(e.target.value)}
                  maxLength={30}
                />
              </Field>
              <Field id="rn-trailer" label="Trailer registration" optional>
                <input
                  value={trailerReg}
                  onChange={(e) => setTrailerReg(e.target.value)}
                  maxLength={30}
                />
              </Field>
              <Field id="rn-transporter" label="Transporter" optional>
                <input
                  value={transporter}
                  onChange={(e) => setTransporter(e.target.value)}
                  maxLength={120}
                />
              </Field>
            </div>
            <Checkbox
              label="Save this truck so it can be picked next time"
              checked={rememberTruck}
              onChange={(e) => setRememberTruck(e.target.checked)}
            />
          </>
        )}
      </section>

      <section className={styles.card}>
        <h3 className={styles.sectionTitle}>Driver</h3>
        <Field id="rn-driver" label="Driver" required error={errors.driverName}>
          <Select
            value={driverId}
            onChange={(e) => setDriverId(e.target.value)}
            options={[
              ...drivers.map((d) => ({
                value: d.driverId,
                label: `${d.fullName}${d.idNumber ? ` · ${d.idNumber}` : ''}`,
              })),
              {
                value: NEW_VALUE,
                label: drivers.length
                  ? 'A driver that is not saved yet'
                  : 'Type the driver details',
              },
            ]}
          />
        </Field>
        {savedDriver ? null : (
          <>
            <div className={styles.formGrid3}>
              <Field id="rn-driver-name" label="Driver name" required error={errors.driverName}>
                <input
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  maxLength={120}
                />
              </Field>
              <Field id="rn-driver-id" label="ID number" optional>
                <input
                  value={driverIdNumber}
                  onChange={(e) => setDriverIdNumber(e.target.value)}
                  maxLength={40}
                />
              </Field>
              <Field id="rn-driver-phone" label="Phone" optional>
                <input
                  value={driverPhone}
                  onChange={(e) => setDriverPhone(e.target.value)}
                  maxLength={40}
                />
              </Field>
            </div>
            <Checkbox
              label="Save this driver so they can be picked next time"
              checked={rememberDriver}
              onChange={(e) => setRememberDriver(e.target.checked)}
            />
          </>
        )}
      </section>

      <section className={styles.card}>
        <h3 className={styles.sectionTitle}>Signature and stamp</h3>
        <p className={`${styles.muted} ${styles.pre}`}>
          A stored signature or the company stamp is put on when the note is issued, by the owner or
          an administrator. You can also print the note and sign it by hand.
        </p>
        <Radio
          name="rn-sign"
          label="Sign by hand on the printed note"
          checked={signMode === 'HAND'}
          onChange={() => setSignMode('HAND')}
        />
        <Radio
          name="rn-sign"
          label="Use a stored signature"
          hint={
            signers.length === 0
              ? 'No signatures are stored yet. The owner adds them under Stamp & signatures.'
              : undefined
          }
          disabled={signers.length === 0}
          checked={signMode === 'STORED'}
          onChange={() => setSignMode('STORED')}
        />
        {signMode === 'STORED' ? (
          <Field id="rn-signatory" label="Who signs" required error={errors.signatory}>
            <Select
              value={signatoryId}
              onChange={(e) => setSignatoryId(e.target.value)}
              placeholder="Choose who signs"
              options={signers.map((s) => ({
                value: s.signatoryId,
                label: `${s.fullName}${s.jobTitle ? ` · ${s.jobTitle}` : ''}`,
              }))}
            />
          </Field>
        ) : null}
        <Checkbox
          label="Put the company stamp on"
          hint={
            canStamp
              ? undefined
              : 'No stamp is stored yet. The owner adds it under Stamp & signatures.'
          }
          disabled={!canStamp}
          checked={applyStamp && canStamp}
          onChange={(e) => setApplyStamp(e.target.checked)}
        />
        {!capabilities.sign && (signMode === 'STORED' || applyStamp) ? (
          <p className={styles.muted}>
            Your role cannot issue a note with a stored signature or the stamp. Save the draft; the
            owner or an administrator issues it.
          </p>
        ) : null}
      </section>

      <section className={styles.card}>
        <Field id="rn-notes" label="Notes" optional>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            maxLength={2000}
          />
        </Field>
      </section>

      {command.error ? (
        <ErrorState title="That did not go through" message={command.error} />
      ) : null}
      {Object.keys(errors).length > 0 ? (
        <ErrorState
          title="Please check the form"
          message="Some answers above need a look before this can be saved."
        />
      ) : null}
      <div className={styles.actions}>
        <Button type="submit" loading={command.busy}>
          Save draft
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {command.stepUp}
    </form>
  );
}
