'use client';

import { useRouter } from 'next/navigation';
import { DiscardScope, useDiscardGuard } from '@/design-system/discard-guard';
import { phoneError } from '@/platform/validation/phone';
import { Fragment, useState } from 'react';
import { Checkbox, Select } from '@/design-system/forms';
import { InfoTip } from '@/design-system/info-tip';
import { Button, ErrorState, Field, FieldError, NumericInput } from '@/design-system/primitives';
import {
  WizardActions,
  WizardCard,
  WizardChoice,
  WizardChoices,
  WizardPair,
  WizardQuiet,
  WizardNotice,
  WizardStep,
  useWizard,
} from '@/design-system/wizard';
import { todayInBusinessTime } from '@/modules/expenses/ui/expense-format';
import { formatAmount } from '../../sales-documents/format';
import { useReleaseNoteCommand } from './use-release-note-command';
import { MAX_RELEASE_NOTE_LINES } from '../contracts';
import { MAX_SIGNERS, totalQuantity } from '../domain';
import { litresText, sordKey, sordProblems } from '../sord';
import type { NoicSord } from '../sord-queries';
import type {
  ReleaseNoteCapabilities,
  ReleaseNoteDetail,
  ReleaseNoteFuelOption,
  ReleaseNoteRegister,
  ReleaseNoteSignatoryRow,
} from '../queries';
import { SignerWizard } from './entry-wizards';
import { ReviewFoot, ReviewLine, ReviewSection, WalkButton } from './note-review-parts';
import {
  checkDates,
  checkDepot,
  checkDriver,
  checkProduct,
  checkQuantity,
  checkSigner,
  checkTruck,
  firstLineProblem,
  type Errors,
} from './wizard-checks';

const QUANTITY = /^\d+(\.\d{1,3})?$/;
const NEW_VALUE = '__new__';
const LIST_PATH = '/release-notes';

type NoteStep =
  | 'depot'
  | 'newDepot'
  | 'attention'
  | 'date'
  | 'truck'
  | 'newTruck'
  | 'driver'
  | 'newDriver'
  | 'product'
  | 'sord'
  | 'qty'
  | 'more'
  | 'sign'
  | 'signer'
  | 'stamp'
  | 'letterhead'
  | 'notes'
  | 'review';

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

const FUEL_OTHER = '__other__';

/** Which group on the check screen each question belongs to. */
const REVIEW_GROUP: Partial<Record<NoteStep, string>> = {
  depot: 'Delivery',
  attention: 'Delivery',
  date: 'Delivery',
  truck: 'Transport',
  driver: 'Transport',
  product: 'Fuel',
  sord: 'Fuel',
  sign: 'Signing and print',
  letterhead: 'Signing and print',
  notes: 'Signing and print',
};

/** Makes (or edits) a release note one question at a time. Saving always makes a draft; issuing is a separate step. */
export function NoteEditor({
  tenantId,
  legalEntityId,
  existing,
  register,
  fuels,
  sords,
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
  /** Recorded S-ORDs, with the litres left on each. */
  sords: NoicSord[];
  capabilities: ReleaseNoteCapabilities;
  today: string;
  onSaved: (documentId: string) => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const command = useReleaseNoteCommand(tenantId);
  const depots = register.depots.filter((d) => d.status === 'ACTIVE');
  const trucks = register.trucks.filter((t) => t.status === 'ACTIVE');
  const drivers = register.drivers.filter((d) => d.status === 'ACTIVE');
  const [savedSignatories, setSavedSignatories] = useState<ReleaseNoteSignatoryRow[]>(
    register.signatories,
  );
  const [addingSigner, setAddingSigner] = useState(false);
  const [signatoryNotice, setSignatoryNotice] = useState<string | null>(null);
  const signers = savedSignatories.filter((s) => s.status === 'ACTIVE' && s.hasSignature);
  const canStamp = register.settings.hasStamp;

  const [releaseOrderRef] = useState(existing?.releaseOrderRef ?? '');
  const [issueDate, setIssueDate] = useState(existing?.issueDate ?? todayInBusinessTime());
  const [validUntil, setValidUntil] = useState(existing?.validUntil ?? '');
  // "Release to" is the depot: a saved one (Msasa, Feruka...) or "Other", typed.
  const [depotId, setDepotId] = useState(
    existing?.depotId && depots.some((d) => d.depotId === existing.depotId)
      ? existing.depotId
      : depots.length === 0 || existing
        ? NEW_VALUE
        : '',
  );
  const [depotName, setDepotName] = useState(existing?.depotName ?? '');
  const [rememberDepot, setRememberDepot] = useState(false);
  // The attention line starts from the company's default (set up once) and can change per note.
  // Two choices: the standing addressee (NOIC Depot Manager by default) or "Other", typed.
  const defaultAttention = register.settings.defaultAttention?.trim() || 'NOIC Depot Manager';
  const [attentionOther, setAttentionOther] = useState(
    Boolean(existing?.depotAttention && existing.depotAttention.trim() !== defaultAttention),
  );
  const [attentionText, setAttentionText] = useState(
    existing?.depotAttention && existing.depotAttention.trim() !== defaultAttention
      ? existing.depotAttention
      : '',
  );
  const depotAttention = attentionOther ? attentionText.trim() : defaultAttention;
  const [showLetterhead, setShowLetterhead] = useState(existing?.showLetterhead ?? true);

  const [truckId, setTruckId] = useState(
    existing?.truckId && trucks.some((t) => t.truckId === existing.truckId)
      ? existing.truckId
      : trucks.length === 0 || existing
        ? NEW_VALUE
        : '',
  );
  const [truckReg, setTruckReg] = useState(existing?.truckReg ?? '');
  const [trailerReg, setTrailerReg] = useState(existing?.trailerReg ?? '');
  const [transporter, setTransporter] = useState(existing?.transporterName ?? '');
  const [rememberTruck, setRememberTruck] = useState(true);
  const [driverId, setDriverId] = useState(
    existing?.driverId && drivers.some((d) => d.driverId === existing.driverId)
      ? existing.driverId
      : drivers.length === 0 || existing
        ? NEW_VALUE
        : '',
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
  const [another, setAnother] = useState<boolean | null>(null);
  const [addedFromReview, setAddedFromReview] = useState(false);
  /** True while a saved draft is being walked through from the first question to the last. */
  const [walking, setWalking] = useState(false);
  /** Which groups on the check screen are dropped open; all start closed. */
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  const toggleGroup = (name: string) =>
    setOpenGroups((list) =>
      list.includes(name) ? list.filter((item) => item !== name) : [...list, name],
    );
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [signMode, setSignMode] = useState<'HAND' | 'STORED'>(existing?.signMode ?? 'HAND');
  const [signatoryId, setSignatoryId] = useState(existing?.signatoryId ?? '');
  // Signers 2 to 4: one entry per added row, in order ('' while nobody is picked yet).
  const [furtherSigners, setFurtherSigners] = useState<string[]>(
    [existing?.signatory2Id, existing?.signatory3Id, existing?.signatory4Id].filter(
      (id): id is string => Boolean(id),
    ),
  );
  const pickedSigners = [signatoryId, ...furtherSigners].filter(Boolean);
  function toggleSigner(id: string) {
    const next = pickedSigners.includes(id)
      ? pickedSigners.filter((value) => value !== id)
      : [...pickedSigners, id].slice(0, MAX_SIGNERS);
    setSignatoryId(next[0] ?? '');
    setFurtherSigners(next.slice(1));
  }
  const [applyStamp, setApplyStamp] = useState(existing?.applyStamp ?? false);

  const savedDepot = depots.find((d) => d.depotId === depotId);
  const depotIsNew = depotId === NEW_VALUE;
  const savedTruck = trucks.find((t) => t.truckId === truckId);
  const savedDriver = drivers.find((d) => d.driverId === driverId);
  const truckIsNew = truckId === NEW_VALUE;
  const driverIsNew = driverId === NEW_VALUE;
  const quantities = lines.map((line) => line.quantity.trim()).filter((q) => QUANTITY.test(q));
  const total = quantities.length ? totalQuantity(quantities) : '0';
  const peekFuel =
    lines.length > 1
      ? `${lines.length} products`
      : `${lines[0]?.description.trim() ?? ''} · ${formatAmount(lines[0]?.quantity.trim() || '0', 3, 0)} ${
          lines[0]?.unitLabel === 'Kilograms' ? 'kg' : 'L'
        }`;
  const peekSigner = [signatoryId, ...furtherSigners]
    .map((id) => signers.find((x) => x.signatoryId === id)?.fullName)
    .filter(Boolean)
    .join(', ');

  const sequence: readonly NoteStep[] = [
    'depot',
    ...(depotIsNew ? (['newDepot'] as const) : []),
    'attention',
    'date',
    'truck',
    ...(truckIsNew ? (['newTruck'] as const) : []),
    'driver',
    ...(driverIsNew ? (['newDriver'] as const) : []),
    'product',
    'sord',
    'qty',
    'more',
    'sign',
    ...(signMode === 'STORED' ? (['signer'] as const) : []),
    ...(canStamp ? (['stamp'] as const) : []),
    'letterhead',
    'notes',
    'review',
  ];
  // Leaving from the first question asks before throwing away what was typed.
  const discard = useDiscardGuard();
  const wizard = useWizard<NoteStep>({
    start: existing ? 'review' : 'depot',
    sequence,
    onCancel: discard.guard(onCancel),
  });
  const { step, errors, index } = wizard;
  const line = lines[index] ?? lines[0]!;

  const recorded = sords.filter((sord) => sord.status === 'RECORDED');
  const sordOf = (item: Line) =>
    recorded.find((sord) => sordKey(sord.sordNumber) === sordKey(item.sOrdNumber));
  /** S-ORDs with fuel left that suit this product. */
  const openSords = recorded.filter(
    (sord) =>
      Number(sord.leftLitres) > 0 &&
      (!line.productId || !sord.productId || sord.productId === line.productId),
  );
  /** Lines where the person chose to type a number that is not in the list. */
  const [typedSords, setTypedSords] = useState<number[]>([]);
  const typing = !sordOf(line) && (typedSords.includes(line.key) || line.sOrdNumber.trim() !== '');
  /** What is wrong with the amounts taken from this line's S-ORD, if anything. */
  const sordTrouble = (item: Line): Errors => {
    const sord = sordOf(item);
    if (!sord) return {};
    const same = lines.filter((entry) => sordKey(entry.sOrdNumber) === sordKey(item.sOrdNumber));
    const [message] = sordProblems(same, [sord]);
    return message ? { 'rn-qty': message } : {};
  };

  const setLine = (key: number, change: Partial<Line>) =>
    setLines((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));

  function pickFuel(productId: string) {
    if (productId === FUEL_OTHER || productId === '') {
      setLine(line.key, { productId: '', description: '', unitLabel: 'Litres' });
      return;
    }
    const fuel = fuels.find((f) => f.productId === productId);
    if (fuel)
      setLine(line.key, { productId, description: fuel.name, unitLabel: unitText(fuel.unit) });
  }

  /** From the check screen: change one answer, then come straight back. */
  function editAnswer(to: NoteStep, at?: number) {
    setWalking(false);
    // Coming back, the group that was being changed is still open.
    const group = REVIEW_GROUP[to];
    if (group) setOpenGroups((list) => (list.includes(group) ? list : [...list, group]));
    wizard.change(to, at);
  }

  /** From the check screen of a saved draft: go through every question again, answers filled in. */
  function walkThrough() {
    setWalking(true);
    wizard.go('depot', 0);
  }

  /** The step after this one in the flow as it stands now. */
  function after(from: NoteStep): NoteStep {
    const at = sequence.indexOf(from);
    return sequence[at + 1] ?? 'review';
  }

  const depotReady = () =>
    Object.keys(checkDepot(savedDepot ? savedDepot.name : null, depotName)).length === 0;
  const truckReady = () =>
    Object.keys(checkTruck(savedTruck ? savedTruck.truckReg : null, truckReg)).length === 0;
  const driverReady = () =>
    Object.keys(checkDriver(savedDriver ? savedDriver.fullName : null, driverName)).length === 0;

  /** Every answer, once more, before saving. Sends the person to the first screen with a mistake. */
  function findProblem(): { step: NoteStep; index?: number; found: Errors } | null {
    const depot = checkDepot(savedDepot ? savedDepot.name : null, depotName);
    if (Object.keys(depot).length) return { step: depotIsNew ? 'newDepot' : 'depot', found: depot };
    const dates = checkDates(issueDate, validUntil);
    if (Object.keys(dates).length) return { step: 'date', found: dates };
    const truck = checkTruck(savedTruck ? savedTruck.truckReg : null, truckReg);
    if (Object.keys(truck).length) return { step: truckIsNew ? 'newTruck' : 'truck', found: truck };
    const driver = {
      ...checkDriver(savedDriver ? savedDriver.fullName : null, driverName),
      ...(savedDriver || !phoneError(driverPhone)
        ? {}
        : { 'rn-driver-phone': phoneError(driverPhone)! }),
    };
    if (Object.keys(driver).length)
      return { step: driverIsNew ? 'newDriver' : 'driver', found: driver };
    const bad = firstLineProblem(lines);
    if (bad) {
      const target = lines[bad.index]!;
      const found =
        bad.step === 'product' ? checkProduct(target.description) : checkQuantity(target.quantity);
      return { step: bad.step, index: bad.index, found };
    }
    for (const [position, item] of lines.entries()) {
      const found = sordTrouble(item);
      if (Object.keys(found).length) return { step: 'qty', index: position, found };
    }
    const signer = checkSigner(signMode, signatoryId, furtherSigners);
    if (Object.keys(signer).length) return { step: 'signer', found: signer };
    return null;
  }

  function save() {
    const problem = findProblem();
    if (problem) {
      wizard.show(problem.step, problem.index ?? 0);
      wizard.setErrors(problem.found);
      return;
    }
    void command.send(
      {
        commandType: 'SaveReleaseNoteDraft',
        tenantId,
        legalEntityId,
        ...(existing ? { documentId: existing.id, expectedVersion: existing.version } : {}),
        releaseOrderRef,
        depotId: savedDepot ? savedDepot.depotId : null,
        depotName: savedDepot ? savedDepot.name : depotName,
        rememberDepot: depotIsNew ? rememberDepot : false,
        depotAttention,
        showLetterhead,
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
        rememberTruck: truckIsNew ? rememberTruck : false,
        rememberDriver: driverIsNew ? rememberDriver : false,
        notes,
        signMode,
        signatoryId: signMode === 'STORED' ? signatoryId : null,
        signatory2Id: signMode === 'STORED' ? (furtherSigners[0] ?? null) : null,
        signatory3Id: signMode === 'STORED' ? (furtherSigners[1] ?? null) : null,
        signatory4Id: signMode === 'STORED' ? (furtherSigners[2] ?? null) : null,
        applyStamp: applyStamp && canStamp,
        lines: lines.map((item) => ({
          productId: item.productId || null,
          description: item.description,
          sOrdNumber: item.sOrdNumber,
          quantity: item.quantity.trim(),
          unitLabel: item.unitLabel || 'Litres',
        })),
      },
      (result) => onSaved(String(result.documentId)),
    );
  }

  function next() {
    switch (step) {
      case 'depot': {
        if (!depotId) {
          return wizard.advance({ 'rn-depot-choice': 'Choose a depot.' }, 'newDepot');
        }
        // "Other" with nothing typed still has a screen to fill in.
        return depotIsNew && !depotReady()
          ? wizard.advance({}, 'newDepot')
          : wizard.advance({}, depotIsNew ? 'newDepot' : 'attention', 'review');
      }
      case 'newDepot':
        return wizard.advance(checkDepot(null, depotName), 'attention', 'review');
      case 'attention':
        return wizard.advance(
          attentionOther && !attentionText.trim()
            ? { 'rn-attn': 'Type who the note is addressed to.' }
            : {},
          'date',
          'review',
        );
      case 'date':
        return wizard.advance(checkDates(issueDate, validUntil), 'truck', 'review');
      case 'truck': {
        if (!truckId) {
          return wizard.advance({ 'rn-truck-choice': 'Choose a truck.' }, 'newTruck');
        }
        // A new truck with nothing typed still has a screen to fill in.
        return truckIsNew && !truckReady()
          ? wizard.advance({}, 'newTruck')
          : wizard.advance({}, truckIsNew ? 'newTruck' : 'driver', 'review');
      }
      case 'newTruck':
        return wizard.advance(checkTruck(null, truckReg), 'driver', 'review');
      case 'driver': {
        if (!driverId) {
          return wizard.advance({ 'rn-driver-choice': 'Choose a driver.' }, 'newDriver');
        }
        return driverIsNew && !driverReady()
          ? wizard.advance({}, 'newDriver')
          : wizard.advance({}, driverIsNew ? 'newDriver' : 'product', 'review');
      }
      case 'newDriver':
        return wizard.advance(checkDriver(null, driverName), 'product', 'review');
      case 'product':
        return wizard.advance(checkProduct(line.description), 'sord', 'review');
      case 'sord':
        return wizard.advance({}, 'qty', 'review');
      case 'qty': {
        const basic = checkQuantity(line.quantity);
        const found = Object.keys(basic).length ? basic : sordTrouble(line);
        // Walking through a draft that already has more products: go to the next one.
        if (walking && index < lines.length - 1 && Object.keys(found).length === 0) {
          wizard.go('product', index + 1);
          return true;
        }
        return wizard.advance(found, 'more', 'review');
      }
      case 'more': {
        if (another && lines.length < MAX_RELEASE_NOTE_LINES) {
          setLines((list) => [...list, blankLine()]);
          setAnother(null);
          wizard.go('product', lines.length);
          return;
        }
        setAnother(null);
        if (addedFromReview) {
          setAddedFromReview(false);
          return wizard.advance({}, 'review');
        }
        return wizard.advance({}, 'sign');
      }
      case 'sign':
        return wizard.advance({}, signMode === 'STORED' ? 'signer' : after('sign'), 'review');
      case 'signer':
        return wizard.advance(
          checkSigner(signMode, signatoryId, furtherSigners),
          after('signer'),
          'review',
        );
      case 'stamp':
        return wizard.advance({}, 'letterhead', 'review');
      case 'letterhead':
        return wizard.advance({}, 'notes', 'review');
      case 'notes':
        return wizard.advance({}, 'review');
      default:
        return save();
    }
  }

  const actions = <WizardActions wizard={wizard} onContinue={next} />;
  const lineLabel = lines.length > 1 ? ` (product ${index + 1} of ${lines.length})` : '';

  if (addingSigner) {
    return (
      <>
        <SignerWizard
          row={null}
          command={command}
          scope={{ tenantId, legalEntityId }}
          logins={register.logins}
          onCancel={() => setAddingSigner(false)}
          onSaved={(_message, saved) => {
            setAddingSigner(false);
            if (!saved) return;
            setSavedSignatories((current) => [
              ...current.filter((person) => person.signatoryId !== saved.signatoryId),
              saved,
            ]);
            setSignatoryNotice(
              saved.hasSignature
                ? null
                : `${saved.fullName} was saved, but no signature picture was added. Add a picture or draw a signature before using them as a stored signature.`,
            );
            if (saved.hasSignature) {
              setSignMode('STORED');
              const next = pickedSigners.includes(saved.signatoryId)
                ? pickedSigners
                : [...pickedSigners, saved.signatoryId].slice(0, MAX_SIGNERS);
              setSignatoryId(next[0] ?? '');
              setFurtherSigners(next.slice(1));
            }
          }}
        />
        {command.stepUp}
      </>
    );
  }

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
          {step === 'depot' ? (
            <WizardStep
              wizard={wizard}
              title="Which depot is the fuel released to?"
              hint={
                existing
                  ? undefined
                  : depots.length
                    ? 'Pick a saved depot, or choose Other.'
                    : 'Choose Other and type it.'
              }
            >
              <WizardChoices label="Depot">
                {depots.map((d) => (
                  <WizardChoice
                    key={d.depotId}
                    id={`rn-depot-${d.depotId}`}
                    name="rn-depot"
                    checked={depotId === d.depotId}
                    onPick={() => setDepotId(d.depotId)}
                  >
                    {d.name}
                  </WizardChoice>
                ))}
                <WizardChoice
                  id="rn-depot-new"
                  name="rn-depot"
                  checked={depotIsNew}
                  onPick={() => setDepotId(NEW_VALUE)}
                >
                  Other
                </WizardChoice>
              </WizardChoices>
              <FieldError id="rn-depot-choice-error" error={errors['rn-depot-choice']} />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'newDepot' ? (
            <WizardStep wizard={wizard} title="What is the depot called?">
              <Field id="rn-depot" label="Depot" required error={errors['rn-depot']}>
                <input
                  id="rn-depot"
                  value={depotName}
                  onChange={(e) => setDepotName(e.target.value)}
                  maxLength={200}
                  autoComplete="off"
                />
              </Field>
              <Checkbox
                label="Save this depot so it can be picked next time"
                checked={rememberDepot}
                onChange={(e) => setRememberDepot(e.target.checked)}
              />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'attention' ? (
            <WizardStep
              wizard={wizard}
              title="Who is the note addressed to?"
              hint="Printed under the depot."
            >
              <WizardChoices label="Attention">
                <WizardChoice
                  id="rn-attn-default"
                  name="rn-attn-choice"
                  checked={!attentionOther}
                  onPick={() => setAttentionOther(false)}
                >
                  {defaultAttention}
                </WizardChoice>
                <WizardChoice
                  id="rn-attn-other"
                  name="rn-attn-choice"
                  checked={attentionOther}
                  onPick={() => setAttentionOther(true)}
                >
                  Other
                </WizardChoice>
              </WizardChoices>
              {attentionOther ? (
                <Field
                  id="rn-attn"
                  label="Who is it addressed to?"
                  required
                  error={errors['rn-attn']}
                >
                  <input
                    id="rn-attn"
                    value={attentionText}
                    onChange={(e) => setAttentionText(e.target.value)}
                    maxLength={200}
                    autoComplete="off"
                  />
                </Field>
              ) : null}
              {actions}
            </WizardStep>
          ) : null}

          {step === 'date' ? (
            <WizardStep wizard={wizard} title="What is the date of this note?">
              <WizardPair>
                <Field id="rn-date" label="Date" required error={errors['rn-date']}>
                  <input
                    id="rn-date"
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                  />
                </Field>
                <Field id="rn-valid" label="Valid until" optional error={errors['rn-valid']}>
                  <input
                    id="rn-valid"
                    type="date"
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                  />
                </Field>
              </WizardPair>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'truck' ? (
            <WizardStep wizard={wizard} title="Which truck is collecting?" hint={undefined}>
              <WizardChoices label="Truck">
                {trucks.map((t) => (
                  <WizardChoice
                    key={t.truckId}
                    id={`rn-truck-${t.truckId}`}
                    name="rn-truck"
                    checked={truckId === t.truckId}
                    onPick={() => setTruckId(t.truckId)}
                    detail={[t.trailerReg ? `Trailer ${t.trailerReg}` : '', t.transporterName ?? '']
                      .filter(Boolean)
                      .join(' · ')}
                  >
                    {t.truckReg}
                  </WizardChoice>
                ))}
                <WizardChoice
                  id="rn-truck-new"
                  name="rn-truck"
                  checked={truckIsNew}
                  onPick={() => setTruckId(NEW_VALUE)}
                >
                  A truck that is not saved yet
                </WizardChoice>
              </WizardChoices>
              <FieldError id="rn-truck-choice-error" error={errors['rn-truck-choice']} />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'newTruck' ? (
            <WizardStep wizard={wizard} title="What are the truck details?">
              <Field
                id="rn-truck-reg"
                label="Truck registration"
                required
                error={errors['rn-truck-reg']}
              >
                <input
                  id="rn-truck-reg"
                  value={truckReg}
                  onChange={(e) => setTruckReg(e.target.value)}
                  maxLength={30}
                  autoComplete="off"
                />
              </Field>
              <WizardPair>
                <Field id="rn-trailer" label="Trailer registration" optional>
                  <input
                    id="rn-trailer"
                    value={trailerReg}
                    onChange={(e) => setTrailerReg(e.target.value)}
                    maxLength={30}
                    autoComplete="off"
                  />
                </Field>
                <Field id="rn-transporter" label="Transporter" optional>
                  <input
                    id="rn-transporter"
                    value={transporter}
                    onChange={(e) => setTransporter(e.target.value)}
                    maxLength={120}
                    autoComplete="off"
                  />
                </Field>
              </WizardPair>
              <Checkbox
                label="Save this truck so it can be picked next time"
                checked={rememberTruck}
                onChange={(e) => setRememberTruck(e.target.checked)}
              />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'driver' ? (
            <WizardStep wizard={wizard} title="Who is driving?" hint={undefined}>
              <WizardChoices label="Driver">
                {drivers.map((d) => (
                  <WizardChoice
                    key={d.driverId}
                    id={`rn-driver-${d.driverId}`}
                    name="rn-driver"
                    checked={driverId === d.driverId}
                    onPick={() => setDriverId(d.driverId)}
                    detail={d.idNumber ?? ''}
                  >
                    {d.fullName}
                  </WizardChoice>
                ))}
                <WizardChoice
                  id="rn-driver-new"
                  name="rn-driver"
                  checked={driverIsNew}
                  onPick={() => setDriverId(NEW_VALUE)}
                >
                  A driver that is not saved yet
                </WizardChoice>
              </WizardChoices>
              <FieldError id="rn-driver-choice-error" error={errors['rn-driver-choice']} />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'newDriver' ? (
            <WizardStep wizard={wizard} title="What are the driver’s details?">
              <Field
                id="rn-driver-name"
                label="Driver name"
                required
                error={errors['rn-driver-name']}
              >
                <input
                  id="rn-driver-name"
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  maxLength={120}
                  autoComplete="off"
                />
              </Field>
              <WizardPair>
                <Field id="rn-driver-id" label="ID number" optional>
                  <input
                    id="rn-driver-id"
                    value={driverIdNumber}
                    onChange={(e) => setDriverIdNumber(e.target.value)}
                    maxLength={40}
                    autoComplete="off"
                  />
                </Field>
                <Field
                  id="rn-driver-phone"
                  label="Phone"
                  error={errors['rn-driver-phone']}
                  optional
                >
                  <input
                    id="rn-driver-phone"
                    type="tel"
                    value={driverPhone}
                    onChange={(e) => setDriverPhone(e.target.value)}
                    maxLength={40}
                    autoComplete="off"
                  />
                </Field>
              </WizardPair>
              <Checkbox
                label="Save this driver so they can be picked next time"
                checked={rememberDriver}
                onChange={(e) => setRememberDriver(e.target.checked)}
              />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'product' ? (
            <WizardStep wizard={wizard} title={`Which fuel is being released?${lineLabel}`}>
              {fuels.length > 0 ? (
                <Field id="rn-product" label="Product" required error={errors['rn-product']}>
                  <Select
                    id="rn-product"
                    value={line.productId || (line.description ? FUEL_OTHER : '')}
                    onChange={(e) => pickFuel(e.target.value)}
                    placeholder="Choose the product"
                    options={[
                      ...fuels.map((f) => ({ value: f.productId, label: f.name })),
                      { value: FUEL_OTHER, label: 'Another product (type it)' },
                    ]}
                  />
                </Field>
              ) : null}
              {fuels.length === 0 || (!line.productId && line.description !== '') ? (
                <Field
                  id={fuels.length === 0 ? 'rn-product' : 'rn-product-name'}
                  label="Product name"
                  required
                  error={fuels.length === 0 ? errors['rn-product'] : undefined}
                >
                  <input
                    id={fuels.length === 0 ? 'rn-product' : 'rn-product-name'}
                    value={line.description}
                    onChange={(e) => setLine(line.key, { description: e.target.value })}
                    maxLength={300}
                    autoComplete="off"
                  />
                </Field>
              ) : null}
              {actions}
            </WizardStep>
          ) : null}

          {step === 'sord' ? (
            <WizardStep
              wizard={wizard}
              title={`What is the S-ORD number for ${line.description || 'this product'}?`}
              hint="Not known yet? Leave it empty."
            >
              {openSords.length > 0 ? (
                <WizardChoices label="S-ORD number">
                  {openSords.map((sord) => (
                    <WizardChoice
                      key={sord.id}
                      id={`rn-sord-${sord.id}`}
                      name="rn-sord-choice"
                      checked={sordOf(line)?.id === sord.id}
                      onPick={() => setLine(line.key, { sOrdNumber: sord.sordNumber })}
                      detail={`${sord.depotName} · ${litresText(sord.leftLitres)} L left`}
                    >
                      {sord.sordNumber}
                    </WizardChoice>
                  ))}
                  <WizardChoice
                    id="rn-sord-other"
                    name="rn-sord-choice"
                    checked={typing}
                    onPick={() => {
                      setTypedSords((list) => [...list, line.key]);
                      if (sordOf(line)) setLine(line.key, { sOrdNumber: '' });
                    }}
                  >
                    Another number
                  </WizardChoice>
                </WizardChoices>
              ) : null}
              {openSords.length === 0 || typing ? (
                <Field id="rn-sord" label="S-ORD number" optional error={errors['rn-sord']}>
                  <input
                    id="rn-sord"
                    value={line.sOrdNumber}
                    onChange={(e) => {
                      setTypedSords((list) => [...list, line.key]);
                      setLine(line.key, { sOrdNumber: e.target.value });
                    }}
                    maxLength={40}
                    autoComplete="off"
                  />
                </Field>
              ) : null}
              {actions}
            </WizardStep>
          ) : null}

          {step === 'qty' ? (
            <WizardStep
              wizard={wizard}
              title={`How much ${line.description || 'fuel'} is being released?`}
              hint={
                sordOf(line)
                  ? `${litresText(sordOf(line)!.leftLitres)} litres left on ${sordOf(line)!.sordNumber}.`
                  : undefined
              }
            >
              <NumericInput
                id="rn-qty"
                label="Quantity"
                required
                unit={line.unitLabel === 'Kilograms' ? 'kg' : 'L'}
                value={line.quantity}
                error={errors['rn-qty']}
                onChange={(e) => setLine(line.key, { quantity: e.target.value })}
              />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'more' ? (
            <WizardStep
              wizard={wizard}
              title="Is there another product on this note?"
              hint={`So far: ${formatAmount(total, 3, 0)} in total.`}
            >
              <WizardChoices label="Another product">
                <WizardChoice
                  id="rn-more-no"
                  name="rn-more"
                  checked={another === false}
                  onPick={() => setAnother(false)}
                >
                  No, that is all
                </WizardChoice>
                {lines.length < MAX_RELEASE_NOTE_LINES ? (
                  <WizardChoice
                    id="rn-more-yes"
                    name="rn-more"
                    checked={another === true}
                    onPick={() => setAnother(true)}
                  >
                    Yes, add another product
                  </WizardChoice>
                ) : null}
              </WizardChoices>
              <WizardActions wizard={wizard} onContinue={next} />
            </WizardStep>
          ) : null}

          {step === 'sign' ? (
            <WizardStep
              wizard={wizard}
              title="How will this note be signed?"
              hint="Put on when the note is issued."
            >
              <WizardChoices label="Signing">
                <WizardChoice
                  id="rn-sign-hand"
                  name="rn-sign"
                  checked={signMode === 'HAND'}
                  onPick={() => setSignMode('HAND')}
                >
                  Sign by hand on the printed note
                </WizardChoice>
                {signers.length > 0 ? (
                  <WizardChoice
                    id="rn-sign-stored"
                    name="rn-sign"
                    checked={signMode === 'STORED'}
                    onPick={() => setSignMode('STORED')}
                  >
                    Use a stored signature
                  </WizardChoice>
                ) : null}
              </WizardChoices>
              {signers.length === 0 ? (
                <WizardQuiet>
                  No signatures are stored yet. The owner can add one here before continuing.
                </WizardQuiet>
              ) : null}
              {capabilities.manageAuthority && signers.length < MAX_SIGNERS ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setSignatoryNotice(null);
                    setAddingSigner(true);
                  }}
                >
                  {signers.length === 0 ? 'Add a saved signature' : 'Add another signatory'}
                </Button>
              ) : null}
              {signatoryNotice ? (
                <div role="status">
                  <WizardNotice>{signatoryNotice}</WizardNotice>
                </div>
              ) : null}
              {actions}
            </WizardStep>
          ) : null}

          {step === 'signer' ? (
            <WizardStep
              wizard={wizard}
              title="Whose signature goes on the note?"
              titleAside={
                <InfoTip label="How signing is approved">
                  Each signature goes on only after that person approves it from their own login.
                  The owner can sign without approval.
                </InfoTip>
              }
              hint={`Tick everyone who signs, up to ${MAX_SIGNERS}.`}
            >
              <WizardChoices label="Who signs">
                {signers.map((s) => {
                  const checked = pickedSigners.includes(s.signatoryId);
                  const position = pickedSigners.indexOf(s.signatoryId) + 1;
                  return (
                    <WizardChoice
                      key={s.signatoryId}
                      id={`rn-signer-${s.signatoryId}`}
                      multiple
                      checked={checked}
                      disabled={!checked && pickedSigners.length >= MAX_SIGNERS}
                      onPick={() => toggleSigner(s.signatoryId)}
                      detail={
                        checked && pickedSigners.length > 1 ? `Signature ${position}` : undefined
                      }
                    >
                      {`${s.fullName}${s.jobTitle ? ` · ${s.jobTitle}` : ''}`}
                    </WizardChoice>
                  );
                })}
              </WizardChoices>
              {capabilities.manageAuthority && signers.length < MAX_SIGNERS ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setSignatoryNotice(null);
                    setAddingSigner(true);
                  }}
                >
                  Add another signatory
                </Button>
              ) : null}
              {signatoryNotice ? (
                <div role="status">
                  <WizardNotice>{signatoryNotice}</WizardNotice>
                </div>
              ) : null}
              <FieldError
                id="rn-signatory-error"
                error={errors['rn-signatory'] ?? errors['rn-signatory2']}
              />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'stamp' ? (
            <WizardStep wizard={wizard} title="Put the company stamp on this note?">
              <WizardChoices label="Stamp">
                <WizardChoice
                  id="rn-stamp-yes"
                  name="rn-stamp"
                  checked={applyStamp}
                  onPick={() => setApplyStamp(true)}
                >
                  Yes, put the stamp on
                </WizardChoice>
                <WizardChoice
                  id="rn-stamp-no"
                  name="rn-stamp"
                  checked={!applyStamp}
                  onPick={() => setApplyStamp(false)}
                >
                  No stamp
                </WizardChoice>
              </WizardChoices>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'letterhead' ? (
            <WizardStep
              wizard={wizard}
              title="Print the company letterhead?"
              hint="Choose No for pre-printed paper."
            >
              <WizardChoices label="Letterhead">
                <WizardChoice
                  id="rn-letterhead-yes"
                  name="rn-letterhead"
                  checked={showLetterhead}
                  onPick={() => setShowLetterhead(true)}
                >
                  Yes, print the letterhead
                </WizardChoice>
                <WizardChoice
                  id="rn-letterhead-no"
                  name="rn-letterhead"
                  checked={!showLetterhead}
                  onPick={() => setShowLetterhead(false)}
                >
                  No, leave it off
                </WizardChoice>
              </WizardChoices>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'notes' ? (
            <WizardStep wizard={wizard} title="Anything else to add?" hint="Optional.">
              <Field id="rn-notes" label="Notes" optional>
                <textarea
                  id="rn-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  maxLength={2000}
                />
              </Field>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'review' ? (
            <WizardStep wizard={wizard} title="Check the release note">
              {existing ? <WalkButton onClick={walkThrough} /> : null}
              <ReviewSection
                title="Delivery"
                peek={savedDepot ? savedDepot.name : depotName.trim()}
                open={openGroups.includes('Delivery')}
                onToggle={() => toggleGroup('Delivery')}
              >
                <ReviewLine label="Released to" onChange={() => editAnswer('depot')}>
                  {savedDepot ? savedDepot.name : depotName.trim()}
                </ReviewLine>
                <ReviewLine label="Attention" onChange={() => editAnswer('attention')}>
                  {depotAttention.trim() || '—'}
                </ReviewLine>
                <ReviewLine label="Date" onChange={() => editAnswer('date')}>
                  {releaseOrderRef.trim() ? `${releaseOrderRef.trim()} · ` : ''}
                  {issueDate}
                  {validUntil ? ` → ${validUntil}` : ''}
                </ReviewLine>
              </ReviewSection>
              <ReviewSection
                title="Transport"
                peek={savedTruck ? savedTruck.truckReg : truckReg.trim()}
                open={openGroups.includes('Transport')}
                onToggle={() => toggleGroup('Transport')}
              >
                <ReviewLine label="Truck" onChange={() => editAnswer('truck')}>
                  {savedTruck ? savedTruck.truckReg : truckReg.trim()}
                  {(savedTruck ? savedTruck.trailerReg : trailerReg.trim())
                    ? ` + ${savedTruck ? savedTruck.trailerReg : trailerReg.trim()}`
                    : ''}
                </ReviewLine>
                <ReviewLine label="Driver" onChange={() => editAnswer('driver')}>
                  {savedDriver ? savedDriver.fullName : driverName.trim()}
                </ReviewLine>
              </ReviewSection>
              <ReviewSection
                title="Fuel"
                peek={peekFuel}
                open={openGroups.includes('Fuel')}
                onToggle={() => toggleGroup('Fuel')}
              >
                {lines.map((item, at) => (
                  <Fragment key={item.key}>
                    <ReviewLine
                      label={lines.length > 1 ? `Product ${at + 1}` : 'Product'}
                      onChange={() => editAnswer('product', at)}
                    >
                      {item.description.trim()} · {formatAmount(item.quantity.trim() || '0', 3, 0)}{' '}
                      {item.unitLabel === 'Kilograms' ? 'kg' : 'L'}
                    </ReviewLine>
                    <ReviewLine label="S-ORD number" onChange={() => editAnswer('sord', at)}>
                      {item.sOrdNumber.trim() || <em>Add</em>}
                    </ReviewLine>
                  </Fragment>
                ))}
                {lines.length < MAX_RELEASE_NOTE_LINES || lines.length > 1 ? (
                  <ReviewFoot>
                    {lines.length < MAX_RELEASE_NOTE_LINES ? (
                      <Button
                        type="button"
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                          setLines((list) => [...list, blankLine()]);
                          setAddedFromReview(true);
                          setWalking(false);
                          setAnother(null);
                          wizard.go('product', lines.length);
                        }}
                      >
                        Add product
                      </Button>
                    ) : null}
                    {lines.length > 1 ? (
                      <Button
                        type="button"
                        variant="quiet"
                        size="sm"
                        onClick={() => setLines((list) => list.slice(0, -1))}
                      >
                        Remove last
                      </Button>
                    ) : null}
                  </ReviewFoot>
                ) : null}
              </ReviewSection>
              <ReviewSection
                title="Signing and print"
                peek={signMode === 'STORED' ? peekSigner || 'Stored signature' : 'By hand'}
                open={openGroups.includes('Signing and print')}
                onToggle={() => toggleGroup('Signing and print')}
              >
                <ReviewLine label="Signature" onChange={() => editAnswer('sign')}>
                  {signMode === 'STORED'
                    ? [signatoryId, ...furtherSigners]
                        .map((id) => signers.find((x) => x.signatoryId === id)?.fullName)
                        .filter(Boolean)
                        .join(', ') || 'Stored signature'
                    : 'By hand'}
                  {canStamp && applyStamp ? ' · stamp' : ''}
                </ReviewLine>
                <ReviewLine label="Letterhead" onChange={() => editAnswer('letterhead')}>
                  {showLetterhead ? 'Printed' : 'Off'}
                </ReviewLine>
                <ReviewLine label="Notes" onChange={() => editAnswer('notes')}>
                  {notes.trim() || '—'}
                </ReviewLine>
              </ReviewSection>
              {!capabilities.sign && (signMode === 'STORED' || applyStamp) ? (
                <WizardQuiet>
                  Your role cannot sign or stamp. Save the draft; an owner or administrator issues
                  it.
                </WizardQuiet>
              ) : null}
              {command.error ? (
                <ErrorState
                  title="That did not go through"
                  message={command.error}
                  action={
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => router.push(LIST_PATH)}
                    >
                      Back to the list
                    </Button>
                  }
                />
              ) : null}
              <WizardActions
                wizard={wizard}
                onContinue={next}
                continueLabel="Save draft"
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
