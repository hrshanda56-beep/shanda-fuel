'use client';

import { useState } from 'react';
import { DiscardScope, useDiscardGuard } from '@/design-system/discard-guard';
import { OTHER_VALUE, SelectWithOther } from '@/design-system/forms';
import { ErrorState, Field } from '@/design-system/primitives';
import {
  useWizard,
  WIZARD_REVIEW_HINT,
  WizardActions,
  WizardCard,
  WizardPair,
  WizardStep,
  WizardSummary,
  WizardSummaryRow,
} from '@/design-system/wizard';
import {
  OVER_LOADED_MESSAGE,
  TRANSPORTER_MESSAGE,
  deliveredOverLoaded,
  transportProblems,
} from '../../deliveries/transport';
import { TransportFields, transportSummary } from '../../deliveries/ui/transport-fields';
import { TruckField } from '../../deliveries/ui/truck-field';
import { friendlyDate } from '../../sales-documents/format';
import { litresText } from '../sord';
import type { CustomerLoadScreen } from '../load-queries';
import type { ReleaseNoteFuelOption, ReleaseNoteRegister } from '../queries';
import { TransporterField } from './transporter-field';
import { useReleaseNoteCommand } from './use-release-note-command';

type Step = 'customer' | 'fuel' | 'note' | 'from' | 'truck' | 'delivered' | 'price' | 'review';

const DECIMAL = /^\d{1,12}(\.\d{1,3})?$/;

/** Records fuel going from the depot straight to a customer, one question at a time. */
export function LoadWizard({
  tenantId,
  legalEntityId,
  screen,
  register,
  fuels,
  customers,
  locations,
  today,
  onCancel,
  onSaved,
}: {
  tenantId: string;
  legalEntityId: string;
  screen: CustomerLoadScreen;
  register: ReleaseNoteRegister;
  fuels: ReleaseNoteFuelOption[];
  customers: { customerId: string; name: string }[];
  locations: string[];
  today: string;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const command = useReleaseNoteCommand(tenantId);
  const [customer, setCustomer] = useState('');
  const [typedCustomer, setTypedCustomer] = useState('');
  const [destination, setDestination] = useState('');
  const [productId, setProductId] = useState(fuels.length === 1 ? fuels[0]!.productId : '');
  const [loaded, setLoaded] = useState('');
  const [note, setNote] = useState('');
  const [loadDate, setLoadDate] = useState(today);
  const [supplierId, setSupplierId] = useState('');
  const [depot, setDepot] = useState('');
  const [sordNumber, setSordNumber] = useState('');
  const [transporter, setTransporter] = useState('');
  const [truck, setTruck] = useState('');
  const [driver, setDriver] = useState('');
  const [rate, setRate] = useState('');
  const [shorts, setShorts] = useState('');
  const [delivered, setDelivered] = useState('');

  const customerName =
    customer === OTHER_VALUE
      ? typedCustomer.trim()
      : (customers.find((item) => item.customerId === customer)?.name ?? '');
  const fuelName = fuels.find((fuel) => fuel.productId === productId)?.name ?? '';
  const trucks = register.trucks
    .filter((item) => item.status === 'ACTIVE')
    .map((item) => ({
      registration: item.trailerReg ? `${item.truckReg} + ${item.trailerReg}` : item.truckReg,
      transporterName: item.transporterName,
    }));
  const summary = transportSummary(delivered.trim() || null, rate, shorts);

  const discard = useDiscardGuard();
  const sequence: readonly Step[] = [
    'customer',
    'fuel',
    'note',
    'from',
    'truck',
    'delivered',
    'price',
    'review',
  ];
  const wizard = useWizard<Step>({
    start: 'customer',
    sequence,
    onCancel: discard.guard(onCancel),
  });
  const { step, errors } = wizard;

  const problems = transportProblems(rate, shorts, delivered.trim() || null);
  const priceProblem =
    problems.rate ?? (rate.trim() && !transporter.trim() ? TRANSPORTER_MESSAGE : null);
  const deliveredProblem = !delivered.trim()
    ? null
    : !DECIMAL.test(delivered.trim())
      ? 'Enter the litres delivered as a number.'
      : deliveredOverLoaded(delivered, loaded)
        ? OVER_LOADED_MESSAGE
        : null;

  const checks: Record<Exclude<Step, 'review'>, Record<string, string>> = {
    customer: {
      ...(customerName ? {} : { 'load-customer': 'Choose or type the customer.' }),
      ...(destination.trim() ? {} : { 'load-destination': 'Enter where it is going.' }),
    },
    fuel: {
      ...(productId ? {} : { 'load-fuel': 'Choose the fuel.' }),
      ...(DECIMAL.test(loaded.trim()) && Number(loaded) > 0
        ? {}
        : { 'load-litres': 'Enter an amount above zero (up to 3 decimals).' }),
    },
    note: {
      ...(note.trim() ? {} : { 'load-note': 'Enter the delivery note number.' }),
      ...(loadDate ? {} : { 'load-date': 'Choose the date.' }),
    },
    from: {},
    truck: {},
    delivered: deliveredProblem ? { 'load-delivered': deliveredProblem } : {},
    price: {
      ...(priceProblem ? { 'load-price-rate': priceProblem } : {}),
      ...(problems.shorts ? { 'load-price-shorts': problems.shorts } : {}),
    },
  };

  function save() {
    for (const name of ['customer', 'fuel', 'note', 'delivered', 'price'] as const) {
      if (Object.keys(checks[name]).length) {
        wizard.show(name);
        wizard.setErrors(checks[name]);
        return;
      }
    }
    void command.send(
      {
        commandType: 'RecordCustomerLoad',
        tenantId,
        legalEntityId,
        loadDate,
        deliveryNoteNumber: note.trim(),
        customerId: customer && customer !== OTHER_VALUE ? customer : null,
        customerName,
        destination: destination.trim(),
        supplierId: supplierId || null,
        depotName: depot,
        sordNumber: sordNumber.trim(),
        productId,
        litresLoaded: loaded.trim(),
        litresDelivered: delivered.trim() || null,
        transporterName: transporter.trim(),
        truckReg: truck.trim(),
        driverName: driver.trim(),
        ratePerLitre: rate.trim() || null,
        shortsAmount: shorts.trim() || null,
      },
      (result) => onSaved(String(result.loadId)),
    );
  }

  function next() {
    if (step === 'review') return save();
    const after = sequence[sequence.indexOf(step) + 1] ?? 'review';
    return wizard.advance(checks[step], after, 'review');
  }

  const actions = <WizardActions wizard={wizard} onContinue={next} />;

  return (
    <DiscardScope discard={discard}>
      <WizardCard wide={step === 'review'}>
        <form
          className="form-stack"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            next();
          }}
        >
          {step === 'customer' ? (
            <WizardStep wizard={wizard} title="Who is the fuel for, and where is it going?">
              <Field id="load-customer" label="Customer" error={errors['load-customer']} required>
                <SelectWithOther
                  id="load-customer"
                  placeholder="Choose the customer"
                  options={customers.map((item) => ({
                    value: item.customerId,
                    label: item.name,
                  }))}
                  choice={customer}
                  onChoice={setCustomer}
                  otherLabel="Someone else"
                  detailLabel="Customer's name"
                  detail={typedCustomer}
                  onDetail={setTypedCustomer}
                  detailMaxLength={200}
                />
              </Field>
              <Field
                id="load-destination"
                label="Where is it going?"
                error={errors['load-destination']}
                required
              >
                <input
                  id="load-destination"
                  list="load-destinations"
                  maxLength={200}
                  autoComplete="off"
                  value={destination}
                  onChange={(event) => setDestination(event.target.value)}
                />
              </Field>
              <datalist id="load-destinations">
                {[...new Set(screen.loads.map((item) => item.destination))].map((place) => (
                  <option key={place} value={place} />
                ))}
              </datalist>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'fuel' ? (
            <WizardStep wizard={wizard} title="Which fuel, and how much was loaded?">
              <WizardPair>
                <Field id="load-fuel" label="Fuel" error={errors['load-fuel']} required>
                  <select
                    id="load-fuel"
                    value={productId}
                    onChange={(event) => setProductId(event.target.value)}
                  >
                    <option value="">Choose the fuel</option>
                    {fuels.map((fuel) => (
                      <option key={fuel.productId} value={fuel.productId}>
                        {fuel.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  id="load-litres"
                  label="Litres loaded"
                  error={errors['load-litres']}
                  required
                >
                  <input
                    id="load-litres"
                    inputMode="decimal"
                    autoComplete="off"
                    value={loaded}
                    onChange={(event) => setLoaded(event.target.value)}
                  />
                </Field>
              </WizardPair>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'note' ? (
            <WizardStep wizard={wizard} title="What is on the delivery note?">
              <Field
                id="load-note"
                label="Delivery note number"
                error={errors['load-note']}
                required
              >
                <input
                  id="load-note"
                  maxLength={60}
                  autoComplete="off"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </Field>
              <Field id="load-date" label="Date" error={errors['load-date']} required>
                <input
                  id="load-date"
                  type="date"
                  value={loadDate}
                  onChange={(event) => setLoadDate(event.target.value)}
                />
              </Field>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'from' ? (
            <WizardStep wizard={wizard} title="Where was it collected?" hint="Optional.">
              <Field id="load-supplier" label="Supplier" optional>
                <select
                  id="load-supplier"
                  value={supplierId}
                  onChange={(event) => setSupplierId(event.target.value)}
                >
                  <option value="">Not given</option>
                  {screen.suppliers.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </Field>
              <WizardPair>
                <Field id="load-depot" label="Depot" optional>
                  <select
                    id="load-depot"
                    value={depot}
                    onChange={(event) => setDepot(event.target.value)}
                  >
                    <option value="">Not given</option>
                    {locations.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field id="load-sord" label="S-ORD number" optional>
                  <input
                    id="load-sord"
                    maxLength={40}
                    autoComplete="off"
                    value={sordNumber}
                    onChange={(event) => setSordNumber(event.target.value)}
                  />
                </Field>
              </WizardPair>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'truck' ? (
            <WizardStep wizard={wizard} title="Who is carrying it?" hint="Optional.">
              <TransporterField
                id="load-transporter"
                transporters={register.transporters}
                value={transporter}
                onChange={setTransporter}
              />
              <WizardPair>
                <TruckField
                  id="load-truck"
                  trucks={trucks}
                  carrier={transporter}
                  value={truck}
                  onChange={setTruck}
                />
                <Field id="load-driver" label="Driver" optional>
                  <input
                    id="load-driver"
                    maxLength={120}
                    autoComplete="off"
                    value={driver}
                    onChange={(event) => setDriver(event.target.value)}
                  />
                </Field>
              </WizardPair>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'delivered' ? (
            <WizardStep wizard={wizard} title="How many litres were delivered?">
              <Field
                id="load-delivered"
                label="Litres delivered"
                hint="Leave blank if it has not arrived yet."
                error={errors['load-delivered']}
                optional
              >
                <input
                  id="load-delivered"
                  inputMode="decimal"
                  autoComplete="off"
                  value={delivered}
                  onChange={(event) => setDelivered(event.target.value)}
                />
              </Field>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'price' ? (
            <WizardStep
              wizard={wizard}
              title="What does transport cost?"
              hint="Optional. You can fill this in later."
            >
              <TransportFields
                id="load-price"
                rate={rate}
                onRate={setRate}
                shorts={shorts}
                onShorts={setShorts}
                received={delivered.trim() || null}
                error={errors['load-price-rate']}
                shortsError={errors['load-price-shorts']}
              />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'review' ? (
            <WizardStep wizard={wizard} title="Check the delivery" hint={WIZARD_REVIEW_HINT}>
              <WizardSummary>
                <WizardSummaryRow label="Customer" onChange={() => wizard.change('customer')}>
                  {`${customerName} · ${destination.trim()}`}
                </WizardSummaryRow>
                <WizardSummaryRow label="Fuel" onChange={() => wizard.change('fuel')}>
                  {`${litresText(loaded.trim())} L ${fuelName}`}
                </WizardSummaryRow>
                <WizardSummaryRow label="Delivery note" onChange={() => wizard.change('note')}>
                  {`${note.trim()} · ${friendlyDate(loadDate)}`}
                </WizardSummaryRow>
                <WizardSummaryRow label="Collected from" onChange={() => wizard.change('from')}>
                  {[
                    screen.suppliers.find((item) => item.id === supplierId)?.name,
                    depot,
                    sordNumber.trim(),
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Not given'}
                </WizardSummaryRow>
                <WizardSummaryRow label="Truck and driver" onChange={() => wizard.change('truck')}>
                  {[transporter.trim(), truck.trim(), driver.trim()].filter(Boolean).join(' · ') ||
                    'Not given'}
                </WizardSummaryRow>
                <WizardSummaryRow label="Transport charge" onChange={() => wizard.change('price')}>
                  {summary ?? 'Not given'}
                </WizardSummaryRow>
              </WizardSummary>
              {command.error ? <ErrorState title="Could not save" message={command.error} /> : null}
              <WizardActions
                wizard={wizard}
                onContinue={next}
                continueLabel="Save delivery"
                busy={command.busy}
              />
            </WizardStep>
          ) : null}
        </form>
      </WizardCard>
      {command.stepUp}
    </DiscardScope>
  );
}
