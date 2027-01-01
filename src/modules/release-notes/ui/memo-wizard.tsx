'use client';

import { Fragment, useState } from 'react';
import { DiscardScope, useDiscardGuard } from '@/design-system/discard-guard';
import { Select } from '@/design-system/forms';
import { Button, Field, FieldError, NumericInput } from '@/design-system/primitives';
import {
  useWizard,
  WIZARD_REVIEW_HINT,
  WizardActions,
  WizardCard,
  WizardChoice,
  WizardChoices,
  WizardNotice,
  WizardPair,
  WizardQuiet,
  WizardStep,
} from '@/design-system/wizard';
import { friendlyDate } from '../../sales-documents/format';
import { MAX_NOIC_MEMO_LINES } from '../contracts';
import { balanceLeft, latestByReleaseRef, plainQuantity } from '../memo-refs';
import type { NoicMemoLine, NoicMemoScreen } from '../memo-queries';
import type { ReleaseNoteFuelOption } from '../queries';
import { ReviewFoot, ReviewLine, ReviewSection } from './note-review-parts';
import { useReleaseNoteCommand } from './use-release-note-command';

type Step = 'ref' | 'supplier' | 'fuel' | 'amounts' | 'location' | 'date' | 'more' | 'review';

type Row = {
  key: number;
  lineDate: string;
  /** '' nothing chosen yet, an earlier ref (upper case), or NEW for a ref typed in. */
  refChoice: string;
  releaseRef: string;
  supplierName: string;
  supplierOther: boolean;
  productId: string;
  currentBalanceM3: string;
  quantityM3: string;
  location: string;
  locationOther: boolean;
};

const NEW = '__new__';
const DECIMAL = /^\d{1,9}(\.\d{1,3})?$/;
/** Earlier refs and saved suppliers offered as big answers before the list gets too long. */
const MAX_REF_CHOICES = 6;
const MAX_SUPPLIER_CHOICES = 8;

const refKey = (value: string) => value.trim().toUpperCase();

/** What is still wrong with one row: the screen to go to and the message for its box. */
export function rowProblem(
  row: Omit<Row, 'key' | 'refChoice' | 'supplierOther' | 'locationOther'>,
): { step: Step; found: Record<string, string> } | null {
  if (!row.releaseRef.trim()) {
    return { step: 'ref', found: { 'memo-ref': 'Enter the release ref.' } };
  }
  if (!row.supplierName.trim()) {
    return { step: 'supplier', found: { 'memo-supplier': 'Choose the supplier.' } };
  }
  if (!row.productId) return { step: 'fuel', found: { 'memo-fuel': 'Choose the fuel type.' } };
  const amounts: Record<string, string> = {};
  if (!DECIMAL.test(row.currentBalanceM3.trim())) {
    amounts['memo-balance'] = 'Enter the current balance (up to 3 decimals).';
  }
  if (!DECIMAL.test(row.quantityM3.trim()) || Number(row.quantityM3) <= 0) {
    amounts['memo-quantity'] = 'Enter an amount above zero (up to 3 decimals).';
  }
  if (Object.keys(amounts).length) return { step: 'amounts', found: amounts };
  if (!row.location.trim()) {
    return { step: 'location', found: { 'memo-location': 'Choose the location.' } };
  }
  if (!row.lineDate) return { step: 'date', found: { 'memo-date': 'Choose the date.' } };
  return null;
}

/** Makes a NOIC memo one question at a time, ending on a check screen. */
export function MemoWizard({
  tenantId,
  legalEntityId,
  screen,
  fuels,
  locations,
  today,
  onCancel,
  onSaved,
}: {
  tenantId: string;
  legalEntityId: string;
  screen: NoicMemoScreen;
  fuels: ReleaseNoteFuelOption[];
  locations: string[];
  today: string;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const command = useReleaseNoteCommand(tenantId);
  const earlier = latestByReleaseRef(screen.memos);
  const earlierRefs = [...earlier.entries()];
  const supplierNames = [
    ...new Set([
      ...screen.suppliers.map((supplier) => supplier.name),
      ...screen.memos.flatMap((memo) => memo.lines.map((line) => line.supplierName)),
    ]),
  ];
  const diesel = fuels.find((fuel) => /diesel/i.test(fuel.name))?.productId ?? '';

  const blank = (key: number, previous?: Row): Row => ({
    key,
    lineDate: previous?.lineDate ?? today,
    refChoice: earlierRefs.length ? '' : NEW,
    releaseRef: '',
    supplierName: previous?.supplierName ?? '',
    supplierOther: previous?.supplierOther ?? supplierNames.length === 0,
    productId: previous?.productId ?? diesel,
    currentBalanceM3: '',
    quantityM3: '',
    location: previous?.location ?? '',
    locationOther: previous?.locationOther ?? locations.length === 0,
  });
  const [rows, setRows] = useState<Row[]>(() => [blank(1)]);
  const [another, setAnother] = useState(false);
  const [openRows, setOpenRows] = useState<number[]>([]);

  const discard = useDiscardGuard();
  // A ref used before already has its supplier, fuel and location, so those are not asked again.
  const [current, setCurrent] = useState(0);
  const known = (rows[current]?.refChoice ?? '') !== NEW && Boolean(rows[current]?.refChoice);
  const sequence: readonly Step[] = [
    'ref',
    ...(known ? [] : (['supplier', 'fuel'] as const)),
    'amounts',
    ...(known ? [] : (['location'] as const)),
    ...(current === 0 ? (['date'] as const) : []),
    'more',
    'review',
  ];
  const wizard = useWizard<Step>({
    start: 'ref',
    sequence,
    onCancel: discard.guard(onCancel),
  });
  const { step, index, errors } = wizard;
  if (index !== current && rows[index]) setCurrent(index);
  const row = rows[index] ?? rows[0]!;
  const at = rows[index] ? index : 0;

  const change = (patch: Partial<Row>) =>
    setRows((list) => list.map((item) => (item.key === row.key ? { ...item, ...patch } : item)));

  /** Picking an earlier ref fills in everything known about it, and what was left on it. */
  function pickRef(choice: string) {
    const last: NoicMemoLine | undefined = earlier.get(choice);
    if (!last) {
      change({
        refChoice: NEW,
        ...(row.refChoice && row.refChoice !== NEW ? { releaseRef: '', currentBalanceM3: '' } : {}),
      });
      return;
    }
    change({
      refChoice: choice,
      releaseRef: last.releaseRef,
      supplierName: last.supplierName,
      supplierOther: !supplierNames.includes(last.supplierName),
      productId: fuels.some((fuel) => fuel.productId === last.productId)
        ? last.productId!
        : row.productId,
      location: last.location,
      locationOther: !locations.includes(last.location),
      currentBalanceM3: balanceLeft(last),
    });
  }

  /** The screen after this one, for the row being filled in. */
  const after = (from: Step): Step => sequence[sequence.indexOf(from) + 1] ?? 'review';

  function next() {
    switch (step) {
      case 'ref': {
        if (!row.releaseRef.trim()) {
          return wizard.advance({ 'memo-ref': 'Choose or type the release ref.' }, 'supplier');
        }
        // A typed ref that was used before fills itself in, just like picking it.
        if (row.refChoice === NEW && earlier.has(refKey(row.releaseRef))) {
          pickRef(refKey(row.releaseRef));
          return wizard.advance({}, 'amounts', 'review');
        }
        if (row.refChoice !== NEW) return wizard.advance({}, 'amounts', 'review');
        // A new ref still needs whatever this row does not have yet.
        return wizard.advance({}, 'supplier', row.supplierName ? 'review' : undefined);
      }
      case 'supplier':
        return wizard.advance(
          row.supplierName.trim() ? {} : { 'memo-supplier': 'Choose the supplier.' },
          'fuel',
          'review',
        );
      case 'fuel':
        return wizard.advance(
          row.productId ? {} : { 'memo-fuel': 'Choose the fuel type.' },
          'amounts',
          'review',
        );
      case 'amounts': {
        const problem = rowProblem({
          ...row,
          releaseRef: 'x',
          supplierName: 'x',
          productId: 'x',
          location: 'x',
        });
        return wizard.advance(problem?.found ?? {}, after('amounts'), 'review');
      }
      case 'location':
        return wizard.advance(
          row.location.trim() ? {} : { 'memo-location': 'Choose the location.' },
          after('location'),
          'review',
        );
      case 'date':
        return wizard.advance(
          row.lineDate ? {} : { 'memo-date': 'Choose the date.' },
          'more',
          'review',
        );
      case 'more': {
        if (another && rows.length < MAX_NOIC_MEMO_LINES) {
          addRow();
          return;
        }
        setAnother(false);
        return wizard.advance({}, 'review');
      }
      default:
        return save();
    }
  }

  function addRow() {
    setRows((list) => [
      ...list,
      blank(Math.max(...list.map((item) => item.key)) + 1, list[list.length - 1]),
    ]);
    setAnother(false);
    setCurrent(rows.length);
    wizard.go('ref', rows.length);
  }

  function save() {
    for (const [position, item] of rows.entries()) {
      const problem = rowProblem(item);
      if (problem) {
        setCurrent(position);
        wizard.show(problem.step, position);
        wizard.setErrors(problem.found);
        return;
      }
    }
    void command.send(
      {
        commandType: 'SaveNoicMemo',
        tenantId,
        legalEntityId,
        memoDate: today,
        lines: rows.map((item) => {
          const supplier = screen.suppliers.find(
            (entry) => entry.name.toLowerCase() === item.supplierName.trim().toLowerCase(),
          );
          return {
            lineDate: item.lineDate,
            supplierId: supplier?.supplierId ?? null,
            supplierName: item.supplierName.trim(),
            releaseRef: item.releaseRef.trim(),
            productId: item.productId,
            fuelType: fuels.find((fuel) => fuel.productId === item.productId)?.name ?? '',
            currentBalanceM3: item.currentBalanceM3.trim(),
            quantityM3: item.quantityM3.trim(),
            location: item.location.trim(),
          };
        }),
      },
      (result) => onSaved(String(result.memoId)),
    );
  }

  const actions = <WizardActions wizard={wizard} onContinue={next} />;
  const count = rows.length > 1 ? ` (${at + 1} of ${rows.length})` : '';
  const listSuppliers = supplierNames.length <= MAX_SUPPLIER_CHOICES;
  const overBalance = (item: Row) =>
    DECIMAL.test(item.quantityM3.trim()) &&
    DECIMAL.test(item.currentBalanceM3.trim()) &&
    Number(item.quantityM3) > Number(item.currentBalanceM3);
  const last = earlier.get(refKey(row.releaseRef));
  const fuelName = (productId: string) =>
    fuels.find((fuel) => fuel.productId === productId)?.name ?? '';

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
          {step === 'ref' ? (
            <WizardStep
              wizard={wizard}
              title={`Which release ref are you drawing from?${count}`}
              hint={
                earlierRefs.length ? 'Pick one used before, or add a new one.' : 'As on the paper.'
              }
            >
              {earlierRefs.length ? (
                <WizardChoices label="Release ref">
                  {earlierRefs.slice(0, MAX_REF_CHOICES).map(([key, line]) => {
                    const left = balanceLeft(line);
                    return (
                      <WizardChoice
                        key={key}
                        id={`memo-ref-${key}`}
                        name="memo-ref-choice"
                        checked={row.refChoice === key}
                        onPick={() => pickRef(key)}
                        detail={
                          left
                            ? `${line.supplierName} · ${plainQuantity(left)} M3 left`
                            : line.supplierName
                        }
                      >
                        {line.releaseRef}
                      </WizardChoice>
                    );
                  })}
                  <WizardChoice
                    id="memo-ref-new"
                    name="memo-ref-choice"
                    checked={row.refChoice === NEW}
                    onPick={() => pickRef(NEW)}
                  >
                    Another release ref
                  </WizardChoice>
                </WizardChoices>
              ) : null}
              {row.refChoice === NEW ? (
                <Field id="memo-ref" label="Release ref" required error={errors['memo-ref']}>
                  <input
                    id="memo-ref"
                    maxLength={60}
                    autoComplete="off"
                    value={row.releaseRef}
                    onChange={(event) => change({ releaseRef: event.target.value })}
                  />
                </Field>
              ) : (
                <FieldError id="memo-ref-error" error={errors['memo-ref']} />
              )}
              {actions}
            </WizardStep>
          ) : null}

          {step === 'supplier' ? (
            <WizardStep wizard={wizard} title={`Who is the supplier?${count}`}>
              {listSuppliers && supplierNames.length ? (
                <WizardChoices label="Supplier">
                  {supplierNames.map((name, position) => (
                    <WizardChoice
                      key={name}
                      id={`memo-supplier-${position}`}
                      name="memo-supplier-choice"
                      checked={!row.supplierOther && row.supplierName === name}
                      onPick={() => change({ supplierName: name, supplierOther: false })}
                    >
                      {name}
                    </WizardChoice>
                  ))}
                  <WizardChoice
                    id="memo-supplier-other"
                    name="memo-supplier-choice"
                    checked={row.supplierOther}
                    onPick={() => change({ supplierName: '', supplierOther: true })}
                  >
                    Other
                  </WizardChoice>
                </WizardChoices>
              ) : null}
              {!listSuppliers ? (
                <Field id="memo-supplier-list" label="Supplier">
                  <Select
                    id="memo-supplier-list"
                    value={row.supplierOther ? NEW : row.supplierName}
                    onChange={(event) =>
                      change(
                        event.target.value === NEW
                          ? { supplierName: '', supplierOther: true }
                          : { supplierName: event.target.value, supplierOther: false },
                      )
                    }
                    placeholder="Choose the supplier"
                    options={[
                      ...supplierNames.map((name) => ({ value: name, label: name })),
                      { value: NEW, label: 'Other' },
                    ]}
                  />
                </Field>
              ) : null}
              {row.supplierOther ? (
                <Field
                  id="memo-supplier"
                  label="Supplier name"
                  required
                  error={errors['memo-supplier']}
                >
                  <input
                    id="memo-supplier"
                    maxLength={200}
                    autoComplete="off"
                    value={row.supplierName}
                    onChange={(event) => change({ supplierName: event.target.value })}
                  />
                </Field>
              ) : (
                <FieldError id="memo-supplier-error" error={errors['memo-supplier']} />
              )}
              {actions}
            </WizardStep>
          ) : null}

          {step === 'fuel' ? (
            <WizardStep wizard={wizard} title={`Which fuel?${count}`}>
              <WizardChoices label="Fuel type">
                {fuels.map((fuel) => (
                  <WizardChoice
                    key={fuel.productId}
                    id={`memo-fuel-${fuel.productId}`}
                    name="memo-fuel-choice"
                    checked={row.productId === fuel.productId}
                    onPick={() => change({ productId: fuel.productId })}
                  >
                    {fuel.name}
                  </WizardChoice>
                ))}
              </WizardChoices>
              <FieldError id="memo-fuel-error" error={errors['memo-fuel']} />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'amounts' ? (
            <WizardStep
              wizard={wizard}
              title={`How much are you requesting?${count}`}
              hint="In cubic metres (M3)."
            >
              <WizardPair>
                <NumericInput
                  id="memo-balance"
                  label="Current balance"
                  required
                  unit="M3"
                  value={row.currentBalanceM3}
                  error={errors['memo-balance']}
                  onChange={(event) => change({ currentBalanceM3: event.target.value })}
                />
                <NumericInput
                  id="memo-quantity"
                  label="Quantity requested"
                  required
                  unit="M3"
                  value={row.quantityM3}
                  error={errors['memo-quantity']}
                  onChange={(event) => change({ quantityM3: event.target.value })}
                />
              </WizardPair>
              {last ? (
                <WizardQuiet>
                  {`Last memo for this ref: balance ${plainQuantity(last.currentBalanceM3)} M3, requested ${plainQuantity(last.quantityM3)} M3. Check the balance before saving.`}
                </WizardQuiet>
              ) : null}
              {overBalance(row) ? (
                <div role="status">
                  <WizardNotice>
                    The quantity requested is more than the current balance.
                  </WizardNotice>
                </div>
              ) : null}
              {actions}
            </WizardStep>
          ) : null}

          {step === 'location' ? (
            <WizardStep wizard={wizard} title={`Where is the fuel?${count}`}>
              {locations.length ? (
                <WizardChoices label="Location">
                  {locations.map((name, position) => (
                    <WizardChoice
                      key={name}
                      id={`memo-location-${position}`}
                      name="memo-location-choice"
                      checked={!row.locationOther && row.location === name}
                      onPick={() => change({ location: name, locationOther: false })}
                    >
                      {name}
                    </WizardChoice>
                  ))}
                  <WizardChoice
                    id="memo-location-other"
                    name="memo-location-choice"
                    checked={row.locationOther}
                    onPick={() => change({ location: '', locationOther: true })}
                  >
                    Other
                  </WizardChoice>
                </WizardChoices>
              ) : null}
              {row.locationOther ? (
                <Field
                  id="memo-location"
                  label="Location name"
                  required
                  error={errors['memo-location']}
                >
                  <input
                    id="memo-location"
                    maxLength={100}
                    autoComplete="off"
                    value={row.location}
                    onChange={(event) => change({ location: event.target.value })}
                  />
                </Field>
              ) : (
                <FieldError id="memo-location-error" error={errors['memo-location']} />
              )}
              {actions}
            </WizardStep>
          ) : null}

          {step === 'date' ? (
            <WizardStep wizard={wizard} title={`What date goes on the memo?${count}`}>
              <Field id="memo-date" label="Date" required error={errors['memo-date']}>
                <input
                  id="memo-date"
                  type="date"
                  value={row.lineDate}
                  onChange={(event) => change({ lineDate: event.target.value })}
                />
              </Field>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'more' ? (
            <WizardStep wizard={wizard} title="Is there another release ref on this memo?">
              <WizardChoices label="Another release ref">
                <WizardChoice
                  id="memo-more-no"
                  name="memo-more"
                  checked={!another}
                  onPick={() => setAnother(false)}
                >
                  No, that is all
                </WizardChoice>
                {rows.length < MAX_NOIC_MEMO_LINES ? (
                  <WizardChoice
                    id="memo-more-yes"
                    name="memo-more"
                    checked={another}
                    onPick={() => setAnother(true)}
                  >
                    Yes, add another
                  </WizardChoice>
                ) : null}
              </WizardChoices>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'review' ? (
            <WizardStep wizard={wizard} title="Check the memo" hint={WIZARD_REVIEW_HINT}>
              <div>
                {rows.map((item, position) => {
                  const edit = (to: Step) => {
                    setOpenRows((list) => (list.includes(item.key) ? list : [...list, item.key]));
                    setCurrent(position);
                    wizard.change(to, position);
                  };
                  return (
                    <Fragment key={item.key}>
                      <ReviewSection
                        title={rows.length > 1 ? `Row ${position + 1}` : 'Fuel request'}
                        peek={`${item.releaseRef} · ${item.quantityM3} M3`}
                        open={openRows.includes(item.key)}
                        onToggle={() =>
                          setOpenRows((list) =>
                            list.includes(item.key)
                              ? list.filter((key) => key !== item.key)
                              : [...list, item.key],
                          )
                        }
                      >
                        <ReviewLine label="Release ref" onChange={() => edit('ref')}>
                          {item.releaseRef}
                        </ReviewLine>
                        <ReviewLine label="Supplier" onChange={() => edit('supplier')}>
                          {item.supplierName || <em>Add</em>}
                        </ReviewLine>
                        <ReviewLine label="Fuel type" onChange={() => edit('fuel')}>
                          {fuelName(item.productId) || <em>Add</em>}
                        </ReviewLine>
                        <ReviewLine label="Current balance" onChange={() => edit('amounts')}>
                          {item.currentBalanceM3 ? `${item.currentBalanceM3} M3` : <em>Add</em>}
                        </ReviewLine>
                        <ReviewLine label="Quantity requested" onChange={() => edit('amounts')}>
                          {item.quantityM3 ? `${item.quantityM3} M3` : <em>Add</em>}
                        </ReviewLine>
                        <ReviewLine label="Location" onChange={() => edit('location')}>
                          {item.location || <em>Add</em>}
                        </ReviewLine>
                        <ReviewLine label="Date" onChange={() => edit('date')}>
                          {friendlyDate(item.lineDate)}
                        </ReviewLine>
                        {rows.length > 1 ? (
                          <ReviewFoot>
                            <Button
                              type="button"
                              variant="quiet"
                              size="sm"
                              onClick={() =>
                                setRows((list) => list.filter((entry) => entry.key !== item.key))
                              }
                            >
                              Remove row
                            </Button>
                          </ReviewFoot>
                        ) : null}
                      </ReviewSection>
                      {overBalance(item) ? (
                        <WizardNotice>
                          The quantity requested is more than the current balance.
                        </WizardNotice>
                      ) : null}
                    </Fragment>
                  );
                })}
              </div>
              {rows.length < MAX_NOIC_MEMO_LINES ? (
                <div>
                  <Button type="button" variant="quiet" size="sm" onClick={addRow}>
                    Add another release ref
                  </Button>
                </div>
              ) : null}
              {command.error ? <p role="alert">{command.error}</p> : null}
              <WizardActions
                wizard={wizard}
                onContinue={next}
                continueLabel="Save memo"
                busy={command.busy}
              />
            </WizardStep>
          ) : null}
          {command.stepUp}
        </form>
      </WizardCard>
      {discard.dialog}
    </DiscardScope>
  );
}
