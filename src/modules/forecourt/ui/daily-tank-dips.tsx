'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, NumericInput, type StatusTone } from '@/design-system/primitives';
import { BEHIND_SCREEN_HEADER, OWN_ERRORS_HEADER } from '@/design-system/feedback-provider';
import { formatQuantity, formatTimeInTimeZone } from '@/design-system/formatters';
import { classifyStockVariance } from '../../approvals/operations-alerts';
import type { RecordData } from '../daily-operations-read-model';
import { dipInstantForSheet } from '../dip-time';
import { PumpReadout } from './pump-readout';
import { expectedStockNote, expectedStockProblem } from './tank-expected';
import { tankName } from './tank-name';

type Tank = RecordData['tanks'][number];

const SIGNAL: Record<ReturnType<typeof classifyStockVariance>, [StatusTone, string]> = {
  ok: ['positive', 'Within the allowed difference'],
  watch: ['warning', 'Needs an explanation'],
  alert: ['critical', 'Needs urgent attention'],
  unjudged: ['neutral', 'Not checked yet'],
};

/** What a saved dip means, in plain words: how far it is from what was expected, and whether that is fine. */
function savedSentence(
  variance: string | null,
  label: string,
  noLimit: boolean,
  unit?: 'LITRES' | 'KILOGRAMS',
): string {
  if (variance === null) return '';
  if (Number(variance) === 0) return 'It matches what was expected.';
  const direction = variance.startsWith('-') ? 'below' : 'above';
  const amount = formatQuantity(variance.replace(/^-/, ''), unit);
  return `${amount} ${direction} expected${noLimit ? '.' : ` — ${label.toLowerCase()}.`}`;
}

function newKey(tankId: string) {
  return `ui-tank-dip-${tankId}-${crypto.randomUUID()}`;
}

/** The typed dip on a one-tank screen, as handed to the page that owns Continue. */
export type TypedDip = {
  /** Looks at the typed figure now; false (with the reason beside the box) when it cannot be saved. */
  check: () => boolean;
  /** Saves it. True when there was nothing to save or it saved. */
  save: () => Promise<boolean>;
};

/** What is wrong with a typed dip before it is sent, or null when it can be sent. */
export function typedDipProblem(
  tank: Pick<Tank, 'hasMillimetreChart' | 'unit'>,
  typed: string,
): string | null {
  const reading = typed.trim();
  if (/^\d+(\.\d+)?$/.test(reading)) return null;
  return reading
    ? `Use numbers only, for example ${tank.hasMillimetreChart ? '1450' : '25000'}.`
    : `Enter the ${tank.hasMillimetreChart ? 'dipstick reading in mm' : tank.unit === 'KILOGRAMS' ? 'kilograms in the tank' : 'litres in the tank'} first.`;
}

/**
 * Every tank at the station, in the order of the paper form, whether or not it has a dip yet. A
 * supervisor types the dipstick reading in millimetres and the litres come from the tank's chart;
 * where a tank has no millimetre chart, the litres are typed in. A new dip replaces that tank's
 * earlier dip on this day's sheet.
 */
export function DailyTankDips({
  tenantId,
  stationId,
  timezone,
  reconciliationId,
  record,
  editable,
  onChanged,
  onUnsavedChange,
  onlyTankId,
  registerSave,
  currentVersion,
  latestRecord,
  onSaveFailed,
}: Readonly<{
  tenantId: string;
  stationId: string;
  timezone: string;
  reconciliationId: string;
  record: RecordData;
  editable: boolean;
  onChanged: () => Promise<void>;
  /** The fuels whose typed dip has not been saved yet, so the step can ask for it before moving on. */
  onUnsavedChange?: (fuels: string[]) => void;
  /** Show only this tank (one question per screen); omitted, every tank is listed. */
  onlyTankId?: string;
  /**
   * One question per screen: hands the parent the typed dip, so Continue saves it and no separate
   * Save button is needed. `check` looks at the typed figure at once (and says what is wrong beside
   * the box); `save` stores it (true when there is nothing to save or it saved) and may still be
   * running after the screen has moved on.
   */
  registerSave?: (dip: TypedDip | null) => void;
  /**
   * The sheet's newest version when the page saves figures behind the screen, since `record` can
   * trail a save that has just finished. Omitted, the record's own version is used.
   */
  currentVersion?: () => number;
  /**
   * The newest copy of the sheet. A save that runs after the screen has moved on keeps the other
   * tanks' dips from it, not from the copy this screen was drawn with.
   */
  latestRecord?: () => RecordData | null;
  /** Told why a dip was refused, so a save that ran behind the screen can be explained. */
  onSaveFailed?: (tankId: string, message: string) => void;
}>) {
  const [entries, setEntries] = useState<Record<string, string>>({});
  const [busyTank, setBusyTank] = useState<string | null>(null);
  const [savedTanks, setSavedTanks] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  const setTankError = useCallback((tankId: string, text: string | null) => {
    setErrors((current) => {
      const { [tankId]: _old, ...rest } = current;
      return text ? { ...rest, [tankId]: text } : rest;
    });
  }, []);

  const unsaved = record.tanks
    .filter((tank) => (entries[tank.tankId] ?? '').trim() !== '')
    .map((tank) => tankName(tank, record.tanks));
  const unsavedKey = unsaved.join('\u0000');
  useEffect(() => {
    onUnsavedChange?.(unsavedKey ? unsavedKey.split('\u0000') : []);
    return () => onUnsavedChange?.([]);
  }, [unsavedKey, onUnsavedChange]);

  const post = useCallback(
    async (url: string, key: string, body: Record<string, unknown>) => {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': key,
          // The tank says what happened, in words, so the general "Saved" toast stays quiet.
          'x-own-confirmation': '1',
          // The tank explains a refusal beside the box (or, saved behind the screen, back on it).
          [OWN_ERRORS_HEADER]: '1',
          // One tank per screen: the dip is saved behind the next screen, so nobody waits on it.
          ...(onlyTankId ? { [BEHIND_SCREEN_HEADER]: '1' } : {}),
        },
        body: JSON.stringify(body),
      });
      const result = (await response.json().catch(() => null)) as {
        error?: string;
        message?: string;
        dipId?: string;
      } | null;
      if (!response.ok) throw new Error(result?.message ?? 'The dip could not be saved.');
      return result ?? {};
    },
    [onlyTankId],
  );

  const check = useCallback(
    (tank: Tank): boolean => {
      const problem = typedDipProblem(tank, entries[tank.tankId] ?? '');
      if (problem) setTankError(tank.tankId, problem);
      return problem === null;
    },
    [entries, setTankError],
  );

  const save = useCallback(
    async (tank: Tank): Promise<boolean> => {
      const reading = (entries[tank.tankId] ?? '').trim();
      if (!check(tank)) return false;
      // The other tanks' dips are kept from the newest sheet, which may be newer than this screen's.
      const sheet = latestRecord?.() ?? record;
      setBusyTank(tank.tankId);
      setTankError(tank.tankId, null);
      try {
        const dip = await post('/api/inventory/commands', newKey(tank.tankId), {
          commandType: 'RecordTankDip',
          tenantId,
          stationId,
          tankId: tank.tankId,
          measuredAt: dipInstantForSheet(new Date(), record.business_date, timezone).toISOString(),
          ...(tank.hasMillimetreChart
            ? { rawMeasurement: reading, measurementUnit: 'mm' }
            : { physicalLitres: reading }),
        });
        if (!dip.dipId) throw new Error('The dip was not saved.');
        const kept = sheet.dips
          .filter((existing) => existing.tankId !== tank.tankId)
          .map((existing) => {
            const other = sheet.tanks.find((candidate) => candidate.tankId === existing.tankId);
            return { dipId: existing.dipId, tankId: existing.tankId, productId: other?.productId };
          });
        await post('/api/forecourt/commands', newKey(tank.tankId), {
          commandType: 'LinkTankDips',
          tenantId,
          stationId,
          reconciliationId,
          expectedVersion: Math.max(sheet.version, currentVersion?.() ?? 0),
          dips: [...kept, { dipId: dip.dipId, tankId: tank.tankId, productId: tank.productId }],
        });
        setEntries((current) => {
          const { [tank.tankId]: _saved, ...rest } = current;
          return rest;
        });
        await onChanged();
        setSavedTanks((current) => new Set(current).add(tank.tankId));
        // On to the next tank that still needs a dip, so a round of dips is typed without the mouse.
        const index = record.tanks.findIndex((candidate) => candidate.tankId === tank.tankId);
        const next = record.tanks
          .slice(index + 1)
          .find(
            (candidate) =>
              !record.dips.some((existing) => existing.tankId === candidate.tankId) &&
              !(entries[candidate.tankId] ?? '').trim(),
          );
        if (next && !onlyTankId) document.getElementById(`dip-${next.tankId}`)?.focus();
        return true;
      } catch (cause) {
        const raw = cause instanceof Error ? cause.message : '';
        const outOfDate = /stale|version/i.test(raw);
        // Bring the sheet up to date so the next press works, without losing what was typed.
        if (outOfDate) await onChanged().catch(() => undefined);
        const overCapacity = /exceed tank capacity/i.test(raw);
        const capacity = Number(tank.capacityLitres);
        const message = outOfDate
          ? 'Someone else changed this sheet, so we refreshed it. Your reading is still here. Try again.'
          : overCapacity
            ? `That is more than the tank can hold${
                Number.isFinite(capacity) && capacity > 0
                  ? ` (${capacity.toLocaleString('en-US')} L)`
                  : ''
              }. Check the reading and try again.`
            : 'The dip could not be saved. Your reading is still here. Try again.';
        setTankError(tank.tankId, message);
        onSaveFailed?.(tank.tankId, message);
        return false;
      } finally {
        setBusyTank(null);
      }
    },
    [
      check,
      entries,
      latestRecord,
      onChanged,
      onSaveFailed,
      currentVersion,
      onlyTankId,
      post,
      record,
      reconciliationId,
      setTankError,
      stationId,
      tenantId,
      timezone,
    ],
  );

  const soleTank = onlyTankId ? record.tanks.find((tank) => tank.tankId === onlyTankId) : undefined;
  const soleReading = soleTank ? (entries[soleTank.tankId] ?? '').trim() : '';
  // Always the latest save for the one tank on screen, so Continue never saves a stale closure.
  const saveFunctionRef = useRef(save);
  const checkFunctionRef = useRef(check);
  const typedRef = useRef<TypedDip>({ check: () => true, save: async () => true });
  useEffect(() => {
    saveFunctionRef.current = save;
    checkFunctionRef.current = check;
  }, [save, check]);
  useEffect(() => {
    typedRef.current = {
      check: () => (soleTank && soleReading ? checkFunctionRef.current(soleTank) : true),
      save: async () => (soleTank && soleReading ? saveFunctionRef.current(soleTank) : true),
    };
  }, [soleReading, soleTank]);
  useEffect(() => {
    if (!registerSave) return;
    // Read when Continue is pressed, so it is always the dip as typed on the screen.
    registerSave({
      check: () => typedRef.current.check(),
      save: () => typedRef.current.save(),
    });
    return () => registerSave(null);
  }, [registerSave]);

  if (record.tanks.length === 0) {
    return <p className="muted-small">No tanks are set up for this station yet.</p>;
  }

  return (
    <div className="tank-list">
      {record.tanks
        .filter((tank) => !onlyTankId || tank.tankId === onlyTankId)
        .map((tank) => {
          const dip = record.dips.find((entry) => entry.tankId === tank.tankId);
          const variance = record.totals.stockVariance[tank.tankId] ?? null;
          // With no usable expected stock, the difference is meaningless, so it is not shown.
          const stockProblem = expectedStockProblem(
            tank.expectedLitres,
            tank.unit,
            // Two tanks of one fuel share one set of books, so a single tank has no expected figure.
            record.tanks.some(
              (other) => other.tankId !== tank.tankId && other.productId === tank.productId,
            ),
          );
          const [tone, label] =
            SIGNAL[
              classifyStockVariance(
                dip ? variance : null,
                tank.toleranceLitres,
                tank.redLitres ?? null,
              )
            ];
          return (
            <article
              key={tank.tankId}
              className="tank-row"
              data-saved={savedTanks.has(tank.tankId) && dip ? '' : undefined}
            >
              {onlyTankId ? (
                // One tank on its own screen: the question is already the heading, so the row is
                // just the box and one small line.
                <>
                  {stockProblem ? (
                    <p className="tank-row-note" role="status">
                      {expectedStockNote(
                        tank.expectedLitres,
                        record.tanks.some(
                          (other) =>
                            other.tankId !== tank.tankId && other.productId === tank.productId,
                        ),
                      )}
                    </p>
                  ) : null}
                  {stockProblem && !dip ? null : (
                    <p className="tank-row-quiet">
                      {stockProblem
                        ? `Last dip ${formatQuantity(dip?.physicalLitres ?? '0', tank.unit)}`
                        : `Expected ${tank.expectedLitres ? formatQuantity(tank.expectedLitres, tank.unit) : '—'}`}
                      {dip && !stockProblem
                        ? ` · Dip ${formatQuantity(dip.physicalLitres, tank.unit)}${
                            variance !== null
                              ? ` · Difference ${Number(variance) > 0 ? '+' : ''}${formatQuantity(variance, tank.unit)}`
                              : ''
                          } · ${tank.toleranceLitres === null ? 'No allowed difference set' : label}`
                        : ''}
                    </p>
                  )}
                </>
              ) : null}
              {onlyTankId ? null : (
                <header className="pump-row-head">
                  <h3>{tankName(tank, record.tanks)}</h3>
                  {dip?.measuredAt ? (
                    <p className="pump-row-meta">
                      Dipped {formatTimeInTimeZone(dip.measuredAt, timezone)}
                    </p>
                  ) : null}
                </header>
              )}
              {onlyTankId ? null : (
                <div className="tank-row-readings">
                  {stockProblem ? (
                    <p className="field-error" role="alert">
                      {stockProblem}
                    </p>
                  ) : (
                    <PumpReadout
                      label="Expected"
                      value={
                        tank.expectedLitres ? formatQuantity(tank.expectedLitres, tank.unit) : '—'
                      }
                    />
                  )}
                  {dip ? (
                    <>
                      <PumpReadout
                        label="Dip on this sheet"
                        value={formatQuantity(dip.physicalLitres, tank.unit)}
                      />
                      {stockProblem ? null : (
                        <>
                          <PumpReadout
                            label="Difference"
                            value={
                              variance !== null
                                ? `${Number(variance) > 0 ? '+' : ''}${formatQuantity(variance, tank.unit)}`
                                : '—'
                            }
                            result
                          />
                          <PumpReadout
                            label="Result"
                            value={
                              <span className="tank-result" data-tone={tone}>
                                {tank.toleranceLitres === null
                                  ? 'No allowed difference set'
                                  : label}
                              </span>
                            }
                            result
                          />
                        </>
                      )}
                    </>
                  ) : null}
                </div>
              )}
              {!dip && !editable ? <p className="muted-small">No dip was recorded.</p> : null}
              {editable ? (
                <div className="tank-row-entry">
                  <NumericInput
                    id={`dip-${tank.tankId}`}
                    label={
                      tank.hasMillimetreChart
                        ? 'New dip (dipstick, mm)'
                        : tank.unit === 'KILOGRAMS'
                          ? 'New dip (kg in tank)'
                          : 'New dip (litres in tank)'
                    }
                    inputMode="decimal"
                    onKeyDown={(event) => {
                      // One tank per screen: Enter is Continue, which saves the dip on its way.
                      if (event.key === 'Enter' && busyTank === null && !onlyTankId)
                        void save(tank);
                    }}
                    action={
                      onlyTankId ? undefined : (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void save(tank)}
                          disabled={busyTank !== null}
                        >
                          {busyTank === tank.tankId ? 'Saving…' : 'Save dip'}
                        </Button>
                      )
                    }
                    value={entries[tank.tankId] ?? ''}
                    error={errors[tank.tankId]}
                    disabled={busyTank === tank.tankId}
                    onChange={(event) => {
                      setTankError(tank.tankId, null);
                      setSavedTanks((current) => {
                        if (!current.has(tank.tankId)) return current;
                        const next = new Set(current);
                        next.delete(tank.tankId);
                        return next;
                      });
                      setEntries((current) => ({
                        ...current,
                        [tank.tankId]: event.target.value,
                      }));
                    }}
                  />
                </div>
              ) : null}
              {savedTanks.has(tank.tankId) && dip ? (
                <p className="tank-row-confirm" data-tone={tone} role="status">
                  <span aria-hidden="true">✓</span>
                  <span>
                    Dip saved.{' '}
                    {savedSentence(variance, label, tank.toleranceLitres === null, tank.unit)}
                  </span>
                </p>
              ) : null}
            </article>
          );
        })}
    </div>
  );
}
