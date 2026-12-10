'use client';

import { phoneError } from '@/platform/validation/phone';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Button, ErrorState, Field } from '@/design-system/primitives';
import { Select } from '@/design-system/forms';
import {
  WIZARD_REVIEW_HINT,
  WizardActions,
  WizardCard,
  WizardQuiet,
  WizardStep,
  WizardSummary,
  WizardSummaryRow,
  useWizard,
} from '@/design-system/wizard';
import { PICTURE_ACCEPT, isPictureFileType, makePictureJpeg } from '../picture-image';
import type {
  ReleaseNoteDepotRow,
  ReleaseNoteDriverRow,
  ReleaseNoteSignatoryRow,
  ReleaseNoteTruckRow,
} from '../queries';
import type { useReleaseNoteCommand } from './use-release-note-command';
import styles from './release-notes.module.css';

type Command = ReturnType<typeof useReleaseNoteCommand>;

type Common = {
  command: Command;
  scope: { tenantId: string; legalEntityId: string };
  onCancel: () => void;
  onSaved: (message: string, saved?: ReleaseNoteSignatoryRow) => void;
};

const STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'In use' },
  { value: 'INACTIVE', label: 'Not in use any more' },
];

const dataUrl = (jpeg: string) => `data:image/jpeg;base64,${jpeg}`;
const statusText = (status: string) => (status === 'ACTIVE' ? 'In use' : 'Not in use any more');

function SaveError({ command }: { command: Command }) {
  return command.error ? (
    <ErrorState title="That did not go through" message={command.error} />
  ) : null;
}

/** Add or change a truck, one question at a time. */
export function TruckWizard({
  row,
  command,
  scope,
  onCancel,
  onSaved,
}: Common & { row: ReleaseNoteTruckRow | null }) {
  type Step = 'reg' | 'trailer' | 'transporter' | 'status' | 'review';
  const [reg, setReg] = useState(row?.truckReg ?? '');
  const [trailer, setTrailer] = useState(row?.trailerReg ?? '');
  const [transporter, setTransporter] = useState(row?.transporterName ?? '');
  const [status, setStatus] = useState<string>(row?.status ?? 'ACTIVE');
  const sequence: Step[] = [
    'reg',
    'trailer',
    'transporter',
    ...(row ? (['status'] as const) : []),
    'review',
  ];
  const wizard = useWizard<Step>({ start: 'reg', sequence, onCancel });
  const { step, errors } = wizard;
  const after = (from: Step): Step => sequence[sequence.indexOf(from) + 1] ?? 'review';

  function save() {
    void command.send(
      {
        commandType: 'SaveReleaseNoteTruck',
        ...scope,
        ...(row ? { truckId: row.truckId, expectedVersion: row.version } : {}),
        truckReg: reg,
        trailerReg: trailer,
        transporterName: transporter,
        status,
      },
      () => onSaved('Truck saved.'),
    );
  }

  function next() {
    switch (step) {
      case 'reg':
        return wizard.advance(
          reg.trim() ? {} : { 'tw-reg': 'Type the truck registration.' },
          'trailer',
          'review',
        );
      case 'trailer':
        return wizard.advance({}, 'transporter', 'review');
      case 'transporter':
        return wizard.advance({}, after('transporter'), 'review');
      case 'status':
        return wizard.advance({}, 'review', 'review');
      case 'review':
        return save();
    }
  }

  return (
    <WizardCard>
      <form
        className="form-stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          next();
        }}
      >
        {step === 'reg' ? (
          <WizardStep wizard={wizard} title="What is the truck's registration?">
            <Field id="tw-reg" label="Truck registration" required error={errors['tw-reg']}>
              <input
                id="tw-reg"
                value={reg}
                onChange={(e) => setReg(e.target.value)}
                maxLength={30}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'trailer' ? (
          <WizardStep wizard={wizard} title="Does it pull a trailer?">
            <Field id="tw-trailer" label="Trailer registration" optional>
              <input
                id="tw-trailer"
                value={trailer}
                onChange={(e) => setTrailer(e.target.value)}
                maxLength={30}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'transporter' ? (
          <WizardStep wizard={wizard} title="Which transport company owns it?">
            <Field id="tw-transporter" label="Transporter" optional>
              <input
                id="tw-transporter"
                value={transporter}
                onChange={(e) => setTransporter(e.target.value)}
                maxLength={120}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'status' ? (
          <WizardStep wizard={wizard} title="Should this truck still be used on new notes?">
            <Field id="tw-status" label="Use on new notes">
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={STATUS_OPTIONS}
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'review' ? (
          <WizardStep wizard={wizard} title="Check the truck" hint={WIZARD_REVIEW_HINT}>
            <WizardSummary>
              <WizardSummaryRow label="Truck" onChange={() => wizard.change('reg')}>
                {reg.trim()}
              </WizardSummaryRow>
              <WizardSummaryRow label="Trailer" onChange={() => wizard.change('trailer')}>
                {trailer.trim() || 'None'}
              </WizardSummaryRow>
              <WizardSummaryRow label="Transporter" onChange={() => wizard.change('transporter')}>
                {transporter.trim() || 'Not given'}
              </WizardSummaryRow>
              {row ? (
                <WizardSummaryRow label="Use on new notes" onChange={() => wizard.change('status')}>
                  {statusText(status)}
                </WizardSummaryRow>
              ) : null}
            </WizardSummary>
            <SaveError command={command} />
            <WizardActions
              wizard={wizard}
              onContinue={next}
              continueLabel="Save truck"
              busy={command.busy}
            />
          </WizardStep>
        ) : null}
      </form>
    </WizardCard>
  );
}

/** Add or change a driver, one question at a time. */
export function DriverWizard({
  row,
  command,
  scope,
  onCancel,
  onSaved,
}: Common & { row: ReleaseNoteDriverRow | null }) {
  type Step = 'name' | 'id' | 'phone' | 'status' | 'review';
  const [name, setName] = useState(row?.fullName ?? '');
  const [idNumber, setIdNumber] = useState(row?.idNumber ?? '');
  const [phone, setPhone] = useState(row?.phone ?? '');
  const [status, setStatus] = useState<string>(row?.status ?? 'ACTIVE');
  const sequence: Step[] = ['name', 'id', 'phone', ...(row ? (['status'] as const) : []), 'review'];
  const wizard = useWizard<Step>({ start: 'name', sequence, onCancel });
  const { step, errors } = wizard;
  const after = (from: Step): Step => sequence[sequence.indexOf(from) + 1] ?? 'review';

  function save() {
    void command.send(
      {
        commandType: 'SaveReleaseNoteDriver',
        ...scope,
        ...(row ? { driverId: row.driverId, expectedVersion: row.version } : {}),
        fullName: name,
        idNumber,
        phone,
        status,
      },
      () => onSaved('Driver saved.'),
    );
  }

  function next() {
    switch (step) {
      case 'name':
        return wizard.advance(
          name.trim() ? {} : { 'dw-name': 'Type the driver name.' },
          'id',
          'review',
        );
      case 'id':
        return wizard.advance({}, 'phone', 'review');
      case 'phone': {
        const problem = phoneError(phone);
        return wizard.advance(problem ? { 'dw-phone': problem } : {}, after('phone'), 'review');
      }
      case 'status':
        return wizard.advance({}, 'review', 'review');
      case 'review':
        return save();
    }
  }

  return (
    <WizardCard>
      <form
        className="form-stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          next();
        }}
      >
        {step === 'name' ? (
          <WizardStep wizard={wizard} title="What is the driver's name?">
            <Field id="dw-name" label="Driver name" required error={errors['dw-name']}>
              <input
                id="dw-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'id' ? (
          <WizardStep wizard={wizard} title="What is their ID number?">
            <Field id="dw-id" label="ID number" optional>
              <input
                id="dw-id"
                value={idNumber}
                onChange={(e) => setIdNumber(e.target.value)}
                maxLength={40}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'phone' ? (
          <WizardStep wizard={wizard} title="What is their phone number?">
            <Field id="dw-phone" label="Phone" error={errors['dw-phone']} optional>
              <input
                id="dw-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={40}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'status' ? (
          <WizardStep wizard={wizard} title="Should this driver still be used on new notes?">
            <Field id="dw-status" label="Use on new notes">
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={STATUS_OPTIONS}
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'review' ? (
          <WizardStep wizard={wizard} title="Check the driver" hint={WIZARD_REVIEW_HINT}>
            <WizardSummary>
              <WizardSummaryRow label="Name" onChange={() => wizard.change('name')}>
                {name.trim()}
              </WizardSummaryRow>
              <WizardSummaryRow label="ID number" onChange={() => wizard.change('id')}>
                {idNumber.trim() || 'Not given'}
              </WizardSummaryRow>
              <WizardSummaryRow label="Phone" onChange={() => wizard.change('phone')}>
                {phone.trim() || 'Not given'}
              </WizardSummaryRow>
              {row ? (
                <WizardSummaryRow label="Use on new notes" onChange={() => wizard.change('status')}>
                  {statusText(status)}
                </WizardSummaryRow>
              ) : null}
            </WizardSummary>
            <SaveError command={command} />
            <WizardActions
              wizard={wizard}
              onContinue={next}
              continueLabel="Save driver"
              busy={command.busy}
            />
          </WizardStep>
        ) : null}
      </form>
    </WizardCard>
  );
}

/** Add or rename a depot fuel is released to, one question at a time. */
export function DepotWizard({
  row,
  command,
  scope,
  onCancel,
  onSaved,
}: Common & { row: ReleaseNoteDepotRow | null }) {
  type Step = 'name' | 'status' | 'review';
  const [name, setName] = useState(row?.name ?? '');
  const [status, setStatus] = useState<string>(row?.status ?? 'ACTIVE');
  const sequence: Step[] = ['name', ...(row ? (['status'] as const) : []), 'review'];
  const wizard = useWizard<Step>({ start: 'name', sequence, onCancel });
  const { step, errors } = wizard;
  const after = (from: Step): Step => sequence[sequence.indexOf(from) + 1] ?? 'review';

  function save() {
    void command.send(
      {
        commandType: 'SaveReleaseNoteDepot',
        ...scope,
        ...(row ? { depotId: row.depotId, expectedVersion: row.version } : {}),
        name,
        status,
      },
      () => onSaved('Depot saved.'),
    );
  }

  function next() {
    switch (step) {
      case 'name':
        return wizard.advance(
          name.trim() ? {} : { 'dp-name': 'Type the depot name.' },
          after('name'),
          'review',
        );
      case 'status':
        return wizard.advance({}, 'review', 'review');
      case 'review':
        return save();
    }
  }

  return (
    <WizardCard>
      <form
        className="form-stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          next();
        }}
      >
        {step === 'name' ? (
          <WizardStep wizard={wizard} title="What is the depot called?">
            <Field id="dp-name" label="Depot name" required error={errors['dp-name']}>
              <input
                id="dp-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={200}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'status' ? (
          <WizardStep wizard={wizard} title="Should this depot still be used on new notes?">
            <Field id="dp-status" label="Use on new notes">
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={STATUS_OPTIONS}
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'review' ? (
          <WizardStep wizard={wizard} title="Check the depot" hint={WIZARD_REVIEW_HINT}>
            <WizardSummary>
              <WizardSummaryRow label="Name" onChange={() => wizard.change('name')}>
                {name.trim()}
              </WizardSummaryRow>
              {row ? (
                <WizardSummaryRow label="Use on new notes" onChange={() => wizard.change('status')}>
                  {statusText(status)}
                </WizardSummaryRow>
              ) : null}
            </WizardSummary>
            <SaveError command={command} />
            <WizardActions
              wizard={wizard}
              onContinue={next}
              continueLabel="Save depot"
              busy={command.busy}
            />
          </WizardStep>
        ) : null}
      </form>
    </WizardCard>
  );
}

/** Add or change a person who signs, one question at a time. Owner only. */
export function SignerWizard({
  row,
  command,
  scope,
  logins,
  onCancel,
  onSaved,
}: Common & {
  row: ReleaseNoteSignatoryRow | null;
  /** Staff who could be linked to this person, so they can approve their own signature. */
  logins: { membershipId: string; name: string }[];
}) {
  type Step = 'name' | 'title' | 'contact' | 'login' | 'signature' | 'status' | 'review';
  const [name, setName] = useState(row?.fullName ?? '');
  const [title, setTitle] = useState(row?.jobTitle ?? '');
  const [contact, setContact] = useState(row?.contactNumber ?? '');
  const [membershipId, setMembershipId] = useState(row?.membershipId ?? '');
  const [status, setStatus] = useState<string>(row?.status ?? 'ACTIVE');
  /** undefined keeps the stored signature, null removes it, a string is a new picture. */
  const [signature, setSignature] = useState<string | null | undefined>(undefined);
  const [pictureError, setPictureError] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sequence: Step[] = [
    'name',
    'title',
    'contact',
    'login',
    'signature',
    ...(row ? (['status'] as const) : []),
    'review',
  ];
  const wizard = useWizard<Step>({ start: 'name', sequence, onCancel });
  const { step, errors } = wizard;
  const after = (from: Step): Step => sequence[sequence.indexOf(from) + 1] ?? 'review';
  const shown = signature === undefined ? (row?.signatureJpegBase64 ?? null) : signature;

  useEffect(() => {
    if (!drawing || step !== 'signature' || !canvas.current) return;
    const context = canvas.current.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.current.width, canvas.current.height);
    context.strokeStyle = '#172321';
    context.lineWidth = 5;
    context.lineCap = 'round';
    context.lineJoin = 'round';
  }, [drawing, step]);

  function canvasPoint(event: ReactPointerEvent<HTMLCanvasElement>) {
    const target = event.currentTarget;
    const bounds = target.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * target.width,
      y: ((event.clientY - bounds.top) / bounds.height) * target.height,
    };
  }

  function startDrawing(event: ReactPointerEvent<HTMLCanvasElement>) {
    const target = event.currentTarget;
    const context = target.getContext('2d');
    if (!context) return;
    target.setPointerCapture(event.pointerId);
    const point = canvasPoint(event);
    context.beginPath();
    context.moveTo(point.x, point.y);
    setHasInk(true);
  }

  function draw(event: ReactPointerEvent<HTMLCanvasElement>) {
    const target = event.currentTarget;
    if (!target.hasPointerCapture(event.pointerId)) return;
    const context = target.getContext('2d');
    if (!context) return;
    const point = canvasPoint(event);
    context.lineTo(point.x, point.y);
    context.stroke();
  }

  function endDrawing(event: ReactPointerEvent<HTMLCanvasElement>) {
    const target = event.currentTarget;
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
  }

  function clearDrawing() {
    const target = canvas.current;
    const context = target?.getContext('2d');
    if (target && context) context.clearRect(0, 0, target.width, target.height);
    setHasInk(false);
  }

  function leaveDrawing() {
    clearDrawing();
    setDrawing(false);
  }

  async function saveDrawing() {
    const target = canvas.current;
    if (!target || !hasInk) return;
    const file = await new Promise<File | null>((resolve) => {
      target.toBlob(
        (blob) => resolve(blob ? new File([blob], 'signature.png', { type: 'image/png' }) : null),
        'image/png',
      );
    });
    if (!file) {
      setPictureError('That drawing could not be used. Please try again.');
      return;
    }
    const accepted = await pick(file);
    if (!accepted) return;
    setDrawing(false);
    setHasInk(false);
  }

  async function pick(file: File | undefined): Promise<boolean> {
    setPictureError(null);
    if (!file) return false;
    if (!isPictureFileType(file.type)) {
      setPictureError('Choose a PNG, JPEG or SVG picture.');
      return false;
    }
    try {
      setSignature(await makePictureJpeg(file, 'signature'));
      return true;
    } catch {
      setPictureError('That picture could not be used. Try a smaller or clearer one.');
      return false;
    }
  }

  function save() {
    void command.send(
      {
        commandType: 'SaveReleaseNoteSignatory',
        ...scope,
        ...(row ? { signatoryId: row.signatoryId, expectedVersion: row.version } : {}),
        fullName: name,
        jobTitle: title,
        contactNumber: contact,
        membershipId: membershipId || null,
        ...(signature !== undefined ? { signatureJpegBase64: signature } : {}),
        status,
      },
      (result) =>
        onSaved(
          result.hasSignature
            ? 'Saved. The signature can be put on release notes.'
            : 'Saved. This person can sign by hand; add a picture or draw a signature to use them here.',
          {
            signatoryId: String(result.signatoryId),
            fullName: name.trim(),
            jobTitle: title.trim() || null,
            contactNumber: contact.trim() || null,
            membershipId: membershipId || null,
            hasSignature: result.hasSignature === true,
            allowedAt: null,
            signatureJpegBase64: shown,
            status: status as 'ACTIVE' | 'INACTIVE',
            version: Number(result.version),
          },
        ),
    );
  }

  function next() {
    switch (step) {
      case 'name':
        return wizard.advance(
          name.trim() ? {} : { 'sw-name': 'Type the name of the person who signs.' },
          'title',
          'review',
        );
      case 'title':
        return wizard.advance({}, 'contact', 'review');
      case 'contact': {
        const problem = phoneError(contact);
        return wizard.advance(problem ? { 'sw-contact': problem } : {}, 'login', 'review');
      }
      case 'login':
        return wizard.advance({}, 'signature', 'review');
      case 'signature':
        leaveDrawing();
        return wizard.advance({}, after('signature'), 'review');
      case 'status':
        return wizard.advance({}, 'review', 'review');
      case 'review':
        return save();
    }
  }

  function backFromSignature() {
    leaveDrawing();
    wizard.back();
  }

  return (
    <WizardCard>
      <form
        className="form-stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          next();
        }}
      >
        {step === 'name' ? (
          <WizardStep wizard={wizard} title="Who signs release notes?">
            <Field id="sw-name" label="Name" required error={errors['sw-name']}>
              <input
                id="sw-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'title' ? (
          <WizardStep wizard={wizard} title="What is their job title?">
            <Field id="sw-title" label="Job title" optional>
              <input
                id="sw-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'contact' ? (
          <WizardStep
            wizard={wizard}
            title="What number can they be reached on?"
            hint="Printed under their signature as the authorised signatory contact."
          >
            <Field id="sw-contact" label="Phone number" error={errors['sw-contact']} optional>
              <input
                id="sw-contact"
                type="tel"
                inputMode="tel"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                maxLength={40}
                autoComplete="off"
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'login' ? (
          <WizardStep
            wizard={wizard}
            title="Which login is theirs?"
            hint="Their signature goes on a note only after they approve it from their own login. Leave blank if they have no login; then only the owner can put their signature on a note."
          >
            <Field id="sw-login" label="Their login" optional>
              <Select
                value={membershipId}
                onChange={(e) => setMembershipId(e.target.value)}
                options={[
                  { value: '', label: 'No login' },
                  ...logins.map((l) => ({ value: l.membershipId, label: l.name })),
                ]}
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'signature' ? (
          <WizardStep
            wizard={wizard}
            title="Add their signature"
            hint="Upload a picture or draw with a finger or mouse. Without one, this person signs by hand on the printed note."
          >
            {drawing ? (
              <div className={styles.signaturePad}>
                <canvas
                  ref={canvas}
                  width={900}
                  height={300}
                  aria-label="Draw the signature"
                  onPointerDown={startDrawing}
                  onPointerMove={draw}
                  onPointerUp={endDrawing}
                  onPointerCancel={endDrawing}
                />
              </div>
            ) : (
              <div className={styles.pictureBox}>
                {shown ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a small stored picture, shown as is
                  <img src={dataUrl(shown)} alt="The signature" />
                ) : (
                  <span className={styles.pictureEmpty}>No signature picture yet.</span>
                )}
              </div>
            )}
            <input
              ref={fileInput}
              type="file"
              accept={PICTURE_ACCEPT}
              hidden
              onChange={async (e) => {
                await pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {drawing ? (
              <div className={styles.actions}>
                <Button type="button" onClick={() => void saveDrawing()} disabled={!hasInk}>
                  Use drawing
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    clearDrawing();
                    setDrawing(false);
                  }}
                >
                  Cancel
                </Button>
                <Button type="button" variant="quiet" onClick={clearDrawing} disabled={!hasInk}>
                  Clear
                </Button>
              </div>
            ) : (
              <div className={styles.actions}>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => fileInput.current?.click()}
                >
                  {shown ? 'Replace picture' : 'Add picture'}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setDrawing(true)}>
                  Draw signature
                </Button>
                {shown ? (
                  <Button type="button" variant="quiet" onClick={() => setSignature(null)}>
                    Remove
                  </Button>
                ) : null}
              </div>
            )}
            {pictureError ? <ErrorState title="Picture" message={pictureError} /> : null}
            <WizardQuiet>
              {shown
                ? 'Saving this signature allows it to be put on release notes.'
                : 'They can still sign by hand. Add a picture or draw a signature to use them here.'}
            </WizardQuiet>
            <WizardActions
              wizard={{ atStart: wizard.atStart, back: backFromSignature }}
              onContinue={next}
            />
          </WizardStep>
        ) : null}
        {step === 'status' ? (
          <WizardStep wizard={wizard} title="Should they still be used on new notes?">
            <Field id="sw-status" label="Use on new notes">
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={STATUS_OPTIONS}
              />
            </Field>
            <WizardActions wizard={wizard} onContinue={next} />
          </WizardStep>
        ) : null}
        {step === 'review' ? (
          <WizardStep wizard={wizard} title="Check the person" hint={WIZARD_REVIEW_HINT}>
            <WizardSummary>
              <WizardSummaryRow label="Name" onChange={() => wizard.change('name')}>
                {name.trim()}
              </WizardSummaryRow>
              <WizardSummaryRow label="Job title" onChange={() => wizard.change('title')}>
                {title.trim() || 'Not given'}
              </WizardSummaryRow>
              <WizardSummaryRow label="Phone" onChange={() => wizard.change('contact')}>
                {contact.trim() || 'Not given'}
              </WizardSummaryRow>
              <WizardSummaryRow label="Login" onChange={() => wizard.change('login')}>
                {logins.find((l) => l.membershipId === membershipId)?.name ?? 'No login'}
              </WizardSummaryRow>
              <WizardSummaryRow label="Signature" onChange={() => wizard.change('signature')}>
                {shown ? 'Signature picture stored' : 'None. Signs by hand.'}
              </WizardSummaryRow>
              {row ? (
                <WizardSummaryRow label="Use on new notes" onChange={() => wizard.change('status')}>
                  {statusText(status)}
                </WizardSummaryRow>
              ) : null}
            </WizardSummary>
            <SaveError command={command} />
            <WizardActions
              wizard={wizard}
              onContinue={next}
              continueLabel="Save person"
              busy={command.busy}
            />
          </WizardStep>
        ) : null}
      </form>
    </WizardCard>
  );
}
