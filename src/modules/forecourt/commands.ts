import 'server-only';

import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { refineMaxMoney } from '../../platform/validation/money-limit';
import { AppError } from '../../platform/errors';
import { meterSegments } from '../../platform/db/schema/a3';
import { ExactDecimal, litres, money, unitPrice } from '../../platform/domain/primitives';
import { deriveBusinessDate, stationLocalToInstant } from '../../platform/domain/business-time';
import { hasAlternateApprover } from '../../platform/security/separation-of-duties';
import {
  executeForecourtCommand,
  type ForecourtCommandContext,
  type ForecourtTransaction,
} from './application';
import {
  databaseForecourtPorts,
  loadForecourtStation,
  loadPriceActivationBoundaries,
} from './persistence';
import {
  businessDayLockedEvent,
  businessDayOpenedEvent,
  shiftStartedEvent,
  meterSegmentSealedEvent,
  priceBoundaryActivatedEvent,
  reconciliationApprovedEvent,
  reconciliationPostedEvent,
  meterBoundaryCreatedEvent,
  meterExceptionResolvedEvent,
  meterReplacedEvent,
  reconciliationRevisionCorrectedEvent,
} from './contracts';
import {
  approvePriceChange,
  preparePriceActivation,
  approveReconciliation,
  calculateReconciliation,
  confirmAttendantHandover,
  confirmBoundary,
  completeShift,
  closeMeters,
  finalizeBusinessDay,
  markOperationsComplete,
  markNotOperated,
  openBusinessDay,
  requestPriceChange,
  requestReconciliationApproval,
  returnReconciliation,
  submitReconciliation,
  startShift,
  lockReconciliation,
  lockBusinessDay,
  postReconciliation,
  sealMeterSegment,
  replaceMeterInstallation,
  type MeterBoundary,
  type MeterSegment,
  type PaymentDeclaration,
  type ReconciliationPaymentCategory,
  type ReconciliationRevision,
  type SellingPrice,
} from './domain';
import { resolveForecourtCommandContext } from './application';
import { shiftOpensAt } from './shift-schedule';
import { RECORDING_FLOOR_DATE } from '../../platform/domain/recording-floor';
import { daysBetween, refusePastDay } from './past-day-rules';
import { isPermissionGranted } from '../../platform/security/permissions';
import { meterNotWorkingForShiftMessage } from './shift-close-messages';
import { metersUnreadMessage } from './price-readings';
import { readLockBlockers } from './lock-blockers';
import { ensureDefaultExpenseCategories } from '../expenses/default-categories';
import {
  describeUnvaluedOpeningStock,
  tanksWithUnvaluedOpeningStock,
} from '../setup/unvalued-opening-stock';

const exceptionResolutionPrefix = 'RESOLVES:';

function exceptionResolutionMarker(exceptionBoundaryId: string, reason: string): string {
  return `${exceptionResolutionPrefix}${exceptionBoundaryId}:${reason}`;
}

async function resolveMeterException(
  transaction: ForecourtTransaction,
  context: ForecourtCommandContext,
  exceptionId: string,
  resolutionBoundaryId: string,
  resolutionKind: string,
  resolutionOptions: {
    correctedSegmentId?: string;
    replacementInstallationId?: string;
  } = {},
): Promise<string> {
  const rows = await transaction.execute<{ id: string }>(sql`
    select app.resolve_meter_exception(
      ${context.tenantId}, ${context.stationId}, ${exceptionId},
      ${resolutionBoundaryId}, ${resolutionKind},
      ${resolutionOptions.correctedSegmentId ?? null}::uuid,
      ${resolutionOptions.replacementInstallationId ?? null}::uuid
    ) as id
  `);
  if (rows.length !== 1 || !rows[0]?.id)
    throw new AppError(
      'CONFLICT',
      'The meter exception is missing, already resolved, or out of scope',
    );
  return rows[0].id;
}

async function assertShiftMeterCloseCompleteness(
  transaction: ForecourtTransaction,
  context: ForecourtCommandContext,
  businessDayId: string,
  shiftId: string,
): Promise<void> {
  const rows = await transaction.execute<{
    open_segments: number;
    effective_segments: number;
    participating_nozzles: number;
    terminal_nozzles: number;
  }>(sql`
    with effective as (
      select m.*,
        app.meter_segment_has_terminal_shift_close(${context.tenantId}, ${context.stationId}, m.id) as has_terminal_close
      from app.effective_meter_segments_for_shift(
        ${context.tenantId}, ${context.stationId}, ${businessDayId}, ${shiftId}
      ) m
    ), open_current as (
      select count(*)::int as count
      from app.meter_segments m
      where m.tenant_id=${context.tenantId} and m.station_id=${context.stationId}
        and m.business_day_id=${businessDayId} and m.shift_id=${shiftId}
        and m.state <> 'SEALED'
        and not exists (
          select 1 from app.meter_segments successor
          where successor.tenant_id=m.tenant_id and successor.station_id=m.station_id
            and successor.business_day_id=m.business_day_id and successor.shift_id=m.shift_id
            and successor.nozzle_id=m.nozzle_id
            and (successor.correction_of_segment_id=m.id or successor.reversal_of_segment_id=m.id)
        )
    )
    select
      (select count from open_current)::int as open_segments,
      count(*)::int as effective_segments,
      count(distinct nozzle_id)::int as participating_nozzles,
      count(distinct nozzle_id) filter (where has_terminal_close)::int as terminal_nozzles
    from effective
  `);
  const row = rows[0];
  if (
    !row ||
    Number(row.open_segments) > 0 ||
    Number(row.effective_segments) === 0 ||
    Number(row.participating_nozzles) !== Number(row.terminal_nozzles)
  ) {
    throw new AppError(
      'CONFLICT',
      'Every operated shift requires sealed meter segments and an authoritative terminal meter-close boundary for each participating nozzle',
    );
  }
  const unresolved = await transaction.execute<{ count: number }>(sql`
    select count(*)::int as count
    from app.meter_exceptions exception
    where exception.tenant_id = ${context.tenantId}
      and exception.station_id = ${context.stationId}
      and exception.business_day_id = ${businessDayId}
      and exception.shift_id = ${shiftId}
      and exception.status = 'BLOCKING'
  `);
  if (Number(unresolved[0]?.count ?? 0) > 0)
    throw new AppError('CONFLICT', 'An unresolved meter-unavailable exception blocks meter close');
}

function isExclusionViolation(error: unknown): boolean {
  const code = (error as { code?: string; cause?: { code?: string } })?.code;
  const causeCode = (error as { cause?: { code?: string } })?.cause?.code;
  return code === '23P01' || causeCode === '23P01';
}

/**
 * Closing the meters of a shift whose figures were entered in the shift workspace: the pump
 * readings saved on its reconciliation become the sealed meter records that sales, stock and
 * approval read. Nothing else creates them.
 *
 * It acts only when the shift has no meter records at all, so a shift that already has boundaries,
 * segments or exceptions is left exactly as it was, and when the figures have been submitted. In
 * every other case it does nothing and the completeness check that follows decides. Each reading
 * is sealed as one segment from the moment the shift was opened to now, at the price the figures
 * were entered with. A reading it cannot seal safely stops the close with a plain reason and
 * changes nothing (the whole command is one transaction).
 */
async function sealMetersFromSavedReadings(
  transaction: ForecourtTransaction,
  context: ForecourtCommandContext,
  businessDayId: string,
  shiftId: string,
  /** A day recorded after the fact: times come from the shift schedule, not the clock. */
  lateDay = false,
): Promise<void> {
  const existing = await transaction.execute<{ count: number }>(sql`
    select (
      (select count(*) from app.meter_segments
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and shift_id = ${shiftId})
      + (select count(*) from app.meter_boundaries
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and shift_id = ${shiftId})
    )::int as count
  `);
  if (Number(existing[0]?.count ?? 0) > 0) return;

  const reconciliations = await transaction.execute<{ id: string; state: string }>(sql`
    select id, state from app.reconciliations
    where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and shift_id = ${shiftId}
    for update
  `);
  const reconciliation = reconciliations[0];
  if (!reconciliation || reconciliation.state === 'DRAFT' || reconciliation.state === 'RETURNED')
    return;

  const readings = await transaction.execute<{
    nozzle_id: string;
    product_id: string;
    opening_reading: string;
    closing_reading: string;
    selling_price_id: string;
  }>(sql`
    select nozzle_id, product_id, opening_reading, closing_reading, selling_price_id
    from app.reconciliation_meter_readings
    where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
      and reconciliation_id = ${reconciliation.id} and shift_id = ${shiftId}
    order by nozzle_id, id
  `);
  if (readings.length === 0) return;

  const shiftRows = await transaction.execute<{
    opened_at: Date | string | null;
    planned_end_at: Date | string;
  }>(sql`
    select opened_at, planned_end_at from app.shifts
    where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${shiftId}
  `);
  const openedAt = shiftRows[0]?.opened_at;
  if (!openedAt) return;
  const startAt = new Date(openedAt).toISOString();
  const now = lateDay
    ? new Date(shiftRows[0]!.planned_end_at).toISOString()
    : await serverNow(transaction);

  const pumpLabel = async (nozzleId: string): Promise<string> => {
    const rows = await transaction.execute<{ pump_number: string; nozzle_number: string }>(sql`
      select p.number as pump_number, n.number as nozzle_number
      from app.nozzles n
      join app.pumps p on p.tenant_id = n.tenant_id and p.station_id = n.station_id and p.id = n.pump_id
      where n.tenant_id = ${context.tenantId} and n.station_id = ${context.stationId} and n.id = ${nozzleId}
    `);
    const row = rows[0];
    return row ? `pump ${row.pump_number} nozzle ${row.nozzle_number}` : 'one of the pumps';
  };
  // The one definition of "this nozzle's meter was working when the shift opened", used both to
  // list every problem up front and to lock the row while sealing, so the two cannot disagree.
  const findWorkingInstallation = async (
    reading: { nozzle_id: string; product_id: string },
    lock: boolean,
  ) => {
    const rows = await transaction.execute<{ installation_id: string; meter_id: string }>(sql`
      select i.id as installation_id, i.meter_id
      from app.meter_installations i
      join app.nozzles n on n.tenant_id = i.tenant_id and n.station_id = i.station_id and n.id = i.nozzle_id
      join app.meters m on m.tenant_id = i.tenant_id and m.id = i.meter_id
      where i.tenant_id = ${context.tenantId} and i.station_id = ${context.stationId}
        and i.nozzle_id = ${reading.nozzle_id} and i.effective_to is null
        and (${lateDay} or i.effective_from <= ${startAt}::timestamptz)
        and n.status = 'ACTIVE' and m.status = 'ACTIVE' and n.product_id = ${reading.product_id}
      limit 1
      ${lock ? sql`for update of i` : sql``}
    `);
    return rows[0];
  };

  const cannotClose = (reason: string, why?: string, extra?: Record<string, unknown>) =>
    new AppError(
      'CONFLICT',
      `This shift can’t be closed yet: ${reason}`,
      why ? { reason: why, ...extra } : undefined,
    );

  if (Date.parse(now) <= Date.parse(startAt))
    throw cannotClose('it only just started. Wait a moment and try again.');

  const seen = new Set<string>();
  for (const reading of readings) {
    if (seen.has(reading.nozzle_id))
      throw cannotClose(
        `${await pumpLabel(reading.nozzle_id)} has two readings. Keep one, then try again.`,
      );
    seen.add(reading.nozzle_id);
  }

  // Name every nozzle whose meter was not working when the shift opened in one go, so the owner
  // fixes them all in one visit to Setup instead of meeting them one Close Shift at a time.
  const notWorking: string[] = [];
  for (const reading of readings) {
    if (!(await findWorkingInstallation(reading, false)))
      notWorking.push(await pumpLabel(reading.nozzle_id));
  }
  if (notWorking.length > 0) {
    throw cannotClose(meterNotWorkingForShiftMessage(notWorking), 'METER_NOT_SET_UP', {
      stationId: context.stationId,
    });
  }

  for (const reading of readings) {
    const label = await pumpLabel(reading.nozzle_id);
    const installation = await findWorkingInstallation(reading, true);
    if (!installation)
      throw cannotClose(meterNotWorkingForShiftMessage(label), 'METER_NOT_SET_UP', {
        stationId: context.stationId,
      });

    const prices = await transaction.execute<{
      id: string;
      unit_price: string;
      currency: 'USD';
    }>(sql`
      select id, unit_price, currency from app.selling_prices
      where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
        and id = ${reading.selling_price_id} and product_id = ${reading.product_id}
        and state = 'ACTIVE'
        and (
          effective_from <= ${startAt}::timestamptz
          -- The same rule as opening the shift: a price that starts later on the same station day
          -- still covers it.
          or (effective_from at time zone (
                select timezone from app.stations
                where tenant_id = ${context.tenantId} and id = ${context.stationId}
              ))::date = (${startAt}::timestamptz at time zone (
                select timezone from app.stations
                where tenant_id = ${context.tenantId} and id = ${context.stationId}
              ))::date
        )
        and (effective_to is null or effective_to >= ${now}::timestamptz)
      for share
    `);
    const price = prices[0];
    if (!price)
      throw cannotClose(
        `the price for ${label} changed during the shift. Ask a manager to close it.`,
      );

    const prior = await transaction.execute<BoundaryRow>(sql`
      select * from app.meter_boundaries
      where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
        and nozzle_id = ${reading.nozzle_id} and meter_installation_id = ${installation.installation_id}
        and reading_status = 'AVAILABLE'
        and (${!lateDay} or effective_at <= ${startAt}::timestamptz)
      order by effective_at desc, id desc limit 1
      for update
    `);
    const priorReading = prior[0] ? boundaryFromRow(prior[0]).reading : undefined;
    if (
      priorReading?.status === 'AVAILABLE' &&
      !new ExactDecimal(priorReading.value).equals(new ExactDecimal(reading.opening_reading))
    )
      throw cannotClose(
        `the opening reading for ${label} should be ${priorReading.value}, not ${reading.opening_reading}. Fix it, then close the shift again.`,
        'OPENING_MISMATCH',
        { expected: priorReading.value, entered: reading.opening_reading },
      );

    const attendantId = context.actor.membershipId;
    const opening = confirmBoundary({
      id: randomUUID(),
      tenantId: context.tenantId,
      stationId: context.stationId,
      nozzleId: reading.nozzle_id,
      meterInstallationId: installation.installation_id,
      businessDayId,
      shiftId,
      reason: 'SHIFT_OPEN',
      reading: { status: 'AVAILABLE', value: reading.opening_reading },
      priorSealedReading: priorReading,
      effectiveAt: startAt,
      confirmedAt: now,
      actor: context.actor,
      responsibleAttendantId: attendantId,
      exceptionReason: priorReading
        ? undefined
        : 'First sealed reading for this meter, taken from the shift figures entered in the workspace',
    });
    const closing = confirmBoundary({
      id: randomUUID(),
      tenantId: context.tenantId,
      stationId: context.stationId,
      nozzleId: reading.nozzle_id,
      meterInstallationId: installation.installation_id,
      businessDayId,
      shiftId,
      reason: 'SHIFT_CLOSE',
      reading: { status: 'AVAILABLE', value: reading.closing_reading },
      effectiveAt: now,
      confirmedAt: now,
      actor: context.actor,
      responsibleAttendantId: attendantId,
    });
    const segment = sealMeterSegment({
      id: randomUUID(),
      tenantId: context.tenantId,
      stationId: context.stationId,
      nozzleId: reading.nozzle_id,
      meterInstallationId: installation.installation_id,
      meterId: installation.meter_id,
      businessDayId,
      shiftId,
      openingBoundary: opening,
      closingBoundary: closing,
      productId: reading.product_id,
      attendantId,
      actor: context.actor,
      unitPrice: price.unit_price,
      sellingPriceId: price.id,
      currency: price.currency,
      startAt,
      endAt: now,
      sealedAt: now,
    });
    for (const boundary of [opening, closing]) {
      if (boundary.reading.status !== 'AVAILABLE') continue;
      await transaction.execute(sql`
        insert into app.meter_boundaries
          (id, tenant_id, station_id, nozzle_id, meter_installation_id, business_day_id, shift_id,
           reason, reading_status, reading_value, effective_at, confirmed_at, confirmed_by, entered_by,
           attendant_id, on_behalf_of, exception_reason, version)
        values (${boundary.id}, ${boundary.tenantId}, ${boundary.stationId}, ${boundary.nozzleId},
          ${boundary.meterInstallationId}, ${boundary.businessDayId}, ${boundary.shiftId}, ${boundary.reason},
          'AVAILABLE', ${boundary.reading.value}, ${boundary.effectiveAt}::timestamptz,
          ${boundary.confirmedAt}::timestamptz, ${boundary.confirmedBy}, ${boundary.enteredBy},
          ${boundary.attendantId}, ${boundary.onBehalfOf ?? null}, ${boundary.exceptionReason ?? null}, 0)
      `);
    }
    try {
      await transaction.insert(meterSegments).values({
        id: segment.id,
        tenantId: segment.tenantId,
        stationId: segment.stationId,
        nozzleId: segment.nozzleId,
        meterInstallationId: segment.meterInstallationId,
        businessDayId: segment.businessDayId,
        shiftId: segment.shiftId,
        openingBoundaryId: segment.openingBoundaryId,
        closingBoundaryId: segment.closingBoundaryId,
        productId: segment.productId,
        attendantId: segment.attendantId,
        enteredBy: segment.enteredBy,
        onBehalfOf: segment.onBehalfOf,
        openingReading: segment.openingReading,
        closingReading: segment.closingReading,
        litres: segment.litres.toString(),
        unitPrice: segment.unitPrice.toString(),
        sellingPriceId: segment.sellingPriceId,
        expectedSaleValue: segment.expectedSaleValue.amount.toString(),
        currency: segment.currency,
        boundaryReason: segment.boundaryReason,
        segmentStartAt: new Date(segment.startAt),
        segmentEndAt: new Date(segment.endAt),
        sealedAt: new Date(segment.sealedAt),
        state: 'OPEN',
        version: 0,
      });
    } catch (error) {
      if (isExclusionViolation(error))
        throw cannotClose(
          `the readings for ${label} overlap another shift. Close the earlier shift first.`,
        );
      throw error;
    }
    const sealed = await transaction.execute(sql`
      select app.seal_meter_segment(${context.tenantId}, ${context.stationId}, ${segment.id}, 0) as id
    `);
    if (sealed.length !== 1 || !sealed[0]?.id)
      throw cannotClose(
        `the readings for ${label} could not be saved. Nothing was changed. Try again.`,
      );
    await transaction.execute(sql`
      update app.meter_installations
      set version = version + 1
      where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
        and id = ${installation.installation_id}
    `);
  }
}

async function assertBusinessDayOperationalCompleteness(
  transaction: ForecourtTransaction,
  context: ForecourtCommandContext,
  businessDayId: string,
): Promise<void> {
  const invalid = await transaction.execute<{ count: number }>(sql`
    select count(*)::int as count
    from app.shifts s
    where s.tenant_id = ${context.tenantId}
      and s.station_id = ${context.stationId}
      and s.business_day_id = ${businessDayId}
      and (
        s.state not in ('COMPLETED', 'NOT_OPERATED')
        or (s.state = 'COMPLETED' and (
          not exists (
            select 1 from app.effective_meter_segments_for_shift(
              s.tenant_id, s.station_id, s.business_day_id, s.id
            )
          )
          or exists (
            select 1 from app.meter_segments m
            where m.tenant_id=s.tenant_id and m.station_id=s.station_id
              and m.business_day_id=s.business_day_id and m.shift_id=s.id
              and m.state <> 'SEALED'
              and not exists (
                select 1 from app.meter_segments successor
                where successor.tenant_id=m.tenant_id and successor.station_id=m.station_id
                  and successor.business_day_id=m.business_day_id and successor.shift_id=m.shift_id
                  and successor.nozzle_id=m.nozzle_id
                  and (successor.correction_of_segment_id=m.id or successor.reversal_of_segment_id=m.id)
              )
          )
          or (
            select count(distinct m.nozzle_id)
            from app.effective_meter_segments_for_shift(s.tenant_id, s.station_id, s.business_day_id, s.id) m
          ) <> (
            select count(distinct m.nozzle_id)
            from app.effective_meter_segments_for_shift(s.tenant_id, s.station_id, s.business_day_id, s.id) m
            where app.meter_segment_has_terminal_shift_close(s.tenant_id, s.station_id, m.id)
          )
        ))
      )
  `);
  if (Number(invalid[0]?.count ?? 0) > 0)
    throw new AppError(
      'CONFLICT',
      'A shift is not finished yet. Close the meters and complete every shift in the list below, or mark a shift as not operated, then close the day.',
    );
  const unresolved = await transaction.execute<{ count: number }>(sql`
    select count(*)::int as count
    from app.meter_exceptions e
    where e.tenant_id = ${context.tenantId} and e.station_id = ${context.stationId}
      and e.business_day_id = ${businessDayId} and e.status = 'BLOCKING'
  `);
  if (Number(unresolved[0]?.count ?? 0) > 0)
    throw new AppError(
      'CONFLICT',
      'An unresolved meter-unavailable exception blocks day close or lock',
    );
}

async function assertReconciliationSourceCompleteness(
  transaction: ForecourtTransaction,
  context: ForecourtCommandContext,
  businessDayId: string,
  sourceSegmentIds: unknown,
  sourceShiftIds: unknown,
): Promise<void> {
  await assertBusinessDayOperationalCompleteness(transaction, context, businessDayId);
  const actual = await transaction.execute<{ id: string; shift_id: string }>(sql`
    select m.id, m.shift_id
    from app.shifts s
    cross join lateral app.effective_meter_segments_for_shift(
      s.tenant_id, s.station_id, s.business_day_id, s.id
    ) m
    where s.tenant_id=${context.tenantId}
      and s.station_id=${context.stationId}
      and s.business_day_id=${businessDayId}
      and s.state='COMPLETED'
    order by m.id
  `);
  const declared = Array.isArray(sourceSegmentIds)
    ? sourceSegmentIds.filter((value): value is string => typeof value === 'string').sort()
    : [];
  const observed = actual.map((row) => row.id).sort();
  if (declared.length !== observed.length || declared.some((id, index) => id !== observed[index]))
    throw new AppError(
      'CONFLICT',
      'The reconciliation source set must cover every authoritative sealed segment for the business day',
    );
  const declaredShifts = Array.isArray(sourceShiftIds)
    ? sourceShiftIds.filter((value): value is string => typeof value === 'string').sort()
    : [];
  const observedShifts = [...new Set(actual.map((row) => row.shift_id))].sort();
  if (
    declaredShifts.length !== observedShifts.length ||
    declaredShifts.some((id, index) => id !== observedShifts[index])
  )
    throw new AppError(
      'CONFLICT',
      'The reconciliation source shift set must cover every operated sealed shift for the business day',
    );
}

const sealSegmentPayload = z
  .object({
    commandType: z.literal('SealSegment').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    segmentId: z.string().uuid(),
    nozzleId: z.string().uuid(),
    meterInstallationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    shiftId: z.string().uuid(),
    openingBoundaryId: z.string().uuid(),
    closingBoundaryId: z.string().uuid(),
    productId: z.string().uuid(),
    responsibleAttendantId: z.string().uuid(),
    startAt: z.string().datetime(),
    endAt: z.string().datetime(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

type SealSegmentPayload = z.infer<typeof sealSegmentPayload>;

const handoverPayload = z
  .object({
    commandType: z.literal('HandoverAttendant').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    boundaryId: z.string().uuid(),
    priorBoundaryId: z.string().uuid(),
    nozzleId: z.string().uuid(),
    meterInstallationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    shiftId: z.string().uuid(),
    newAttendantId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

type HandoverPayload = z.infer<typeof handoverPayload>;

type BoundaryRow = {
  id: string;
  tenant_id: string;
  station_id: string;
  nozzle_id: string;
  meter_installation_id: string;
  business_day_id: string;
  shift_id: string;
  reason: MeterBoundary['reason'];
  reading_status: MeterBoundary['reading']['status'];
  reading_value: string | null;
  unavailable_reason: string | null;
  effective_at: Date | string;
  confirmed_at: Date | string;
  confirmed_by: string;
  entered_by: string;
  attendant_id: string;
  on_behalf_of: string | null;
  exception_reason: string | null;
  price_change_id: string | null;
  version: number;
};

function requestHash(payload: SealSegmentPayload): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function genericRequestHash(input: unknown): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export async function handoverAttendantFromRequest(request: Request, input: unknown) {
  const payload = handoverPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await resolveForecourtCommandContext({
    request,
    requestedTenantId: payload.tenantId,
    stationId: payload.stationId,
    loadStation: loadForecourtStation,
  });
  return executeForecourtCommand({
    context,
    commandType: 'HandoverAttendant',
    idempotencyKey,
    requestHash: genericRequestHash(payload),
    subjectType: 'MeterBoundary',
    subjectId: payload.boundaryId,
    expectedVersionSubjectId: payload.shiftId,
    expectedVersion: payload.expectedVersion,
    responsibleAttendantId: payload.newAttendantId,
    auditMetadata: {
      priorBoundaryId: payload.priorBoundaryId,
      nozzleId: payload.nozzleId,
      meterInstallationId: payload.meterInstallationId,
      businessDayId: payload.businessDayId,
      shiftId: payload.shiftId,
    },
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const rows = await transaction.execute<
        BoundaryRow & {
          business_day_state: string;
          shift_state: string;
          business_date: string;
        }
      >(sql`
        select b.*, d.state as business_day_state, s.state as shift_state, d.business_date
        from app.meter_boundaries b
        join app.station_business_days d
          on d.tenant_id = b.tenant_id and d.station_id = b.station_id and d.id = b.business_day_id
        join app.shifts s
          on s.tenant_id = b.tenant_id and s.station_id = b.station_id
         and s.id = b.shift_id and s.business_day_id = b.business_day_id
        where b.tenant_id = ${context.tenantId}
          and b.station_id = ${context.stationId}
          and b.id = ${payload.priorBoundaryId}
          and b.nozzle_id = ${payload.nozzleId}
          and b.meter_installation_id = ${payload.meterInstallationId}
          and b.business_day_id = ${payload.businessDayId}
          and b.shift_id = ${payload.shiftId}
          and not exists (
            select 1 from app.meter_boundaries newer
            where newer.tenant_id = b.tenant_id
              and newer.station_id = b.station_id
              and newer.nozzle_id = b.nozzle_id
              and newer.meter_installation_id = b.meter_installation_id
              and newer.business_day_id = b.business_day_id
              and newer.shift_id = b.shift_id
              and newer.reading_status = 'AVAILABLE'
              and (newer.effective_at, newer.id) > (b.effective_at, b.id)
          )
        for update of b, d, s
      `);
      const row = rows[0];
      if (!row) throw new AppError('NOT_FOUND', 'The prior meter boundary was not found');
      if (row.business_day_state !== 'OPEN' || row.shift_state !== 'OPEN') {
        throw new AppError(
          'CONFLICT',
          'Attendant handover requires an open business day and shift',
        );
      }
      const now = await serverNow(transaction);
      const boundary = confirmAttendantHandover({
        id: payload.boundaryId,
        priorBoundary: boundaryFromRow(row),
        tenantId: context.tenantId,
        stationId: context.stationId,
        nozzleId: payload.nozzleId,
        meterInstallationId: payload.meterInstallationId,
        businessDayId: payload.businessDayId,
        shiftId: payload.shiftId,
        newAttendantId: payload.newAttendantId,
        actor: context.actor,
        effectiveAt: now,
        confirmedAt: now,
      });
      await transaction.execute(sql`
        insert into app.meter_boundaries
          (id, tenant_id, station_id, nozzle_id, meter_installation_id, business_day_id, shift_id,
           reason, reading_status, reading_value, unavailable_reason, effective_at, confirmed_at,
           confirmed_by, entered_by, attendant_id, on_behalf_of, exception_reason, version)
        values
          (${boundary.id}, ${boundary.tenantId}, ${boundary.stationId}, ${boundary.nozzleId},
           ${boundary.meterInstallationId}, ${boundary.businessDayId}, ${boundary.shiftId},
           ${boundary.reason}, ${boundary.reading.status},
           ${boundary.reading.status === 'AVAILABLE' ? boundary.reading.value : null},
           ${boundary.reading.status === 'UNAVAILABLE' ? boundary.reading.reason : null},
           ${boundary.effectiveAt}::timestamptz, ${boundary.confirmedAt}::timestamptz,
           ${boundary.confirmedBy}, ${boundary.enteredBy}, ${boundary.attendantId},
           ${boundary.onBehalfOf ?? null}, ${boundary.exceptionReason ?? null}, ${boundary.version})
      `);
      await transaction.execute(sql`
        update app.shifts
        set version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${payload.shiftId} and version = ${payload.expectedVersion}
      `);
      return { result: { boundaryId: boundary.id }, after: boundary };
    },
  });
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string; cause?: { code?: string } })?.code;
  const causeCode = (error as { cause?: { code?: string } })?.cause?.code;
  return code === '23505' || causeCode === '23505';
}

/**
 * Server-trusted, station-scoped shift template lookup. StartShift uses this
 * to derive the planned duration instead of trusting a client-supplied
 * duration or hardcoding an 8-hour business rule in domain logic. A template
 * belonging to a different station never matches (station scope is part of
 * the lookup key, not a post-hoc filter), and an inactive template is
 * rejected explicitly.
 */
async function loadShiftTemplate(
  transaction: ForecourtTransaction,
  tenantId: string,
  stationId: string,
  shiftTemplateId: string,
): Promise<{ durationMinutes: number; startTime: string | null }> {
  const rows = await transaction.execute<{
    duration_minutes: number;
    active: boolean;
    start_time: string | null;
  }>(sql`
    select duration_minutes, active, start_time::text from app.shift_templates
    where tenant_id = ${tenantId} and station_id = ${stationId} and id = ${shiftTemplateId}
    limit 1
  `);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'The shift template was not found for this station');
  if (!row.active) throw new AppError('VALIDATION_FAILED', 'The shift template is not active');
  return { durationMinutes: Number(row.duration_minutes), startTime: row.start_time };
}

function stationClockTime(instant: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const hour = parts.find((part) => part.type === 'hour')?.value;
  const minute = parts.find((part) => part.type === 'minute')?.value;
  if (!hour || !minute)
    throw new AppError('INVARIANT_VIOLATION', 'Station time could not be derived');
  return `${hour}:${minute}`;
}

/** Server-trusted station timezone lookup -- never client-supplied. */
async function loadStationTimezone(
  transaction: ForecourtTransaction,
  tenantId: string,
  stationId: string,
): Promise<{ timezone: string; status: string; clockScheduleEnabled: boolean }> {
  const rows = await transaction.execute<{
    timezone: string;
    status: string;
    clock_schedule_enabled: boolean;
  }>(sql`
    select station.timezone, station.status, exists (
      select 1 from app.shift_templates
      where tenant_id = station.tenant_id and station_id = station.id
        and active and start_time is not null
    ) as clock_schedule_enabled
    from app.stations station
    where station.tenant_id = ${tenantId} and station.id = ${stationId}
    limit 1
  `);
  const station = rows[0];
  if (!station?.timezone)
    throw new AppError('NOT_FOUND', 'The station timezone could not be resolved');
  return {
    timezone: station.timezone,
    status: station.status,
    clockScheduleEnabled: station.clock_schedule_enabled,
  };
}

async function serverNow(
  transaction: Parameters<Parameters<import('../../platform/db').Database['transaction']>[0]>[0],
): Promise<string> {
  const rows = await transaction.execute<{ server_now: Date | string }>(
    sql`select clock_timestamp() as server_now`,
  );
  const value = rows[0]?.server_now;
  if (!value)
    throw new AppError('DEPENDENCY_UNAVAILABLE', 'The database server clock is unavailable');
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

const dayLifecyclePayload = z
  .object({
    commandType: z.literal('OpenBusinessDay').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

export async function openBusinessDayFromRequest(request: Request, input: unknown) {
  const payload = dayLifecyclePayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'OpenBusinessDay',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'StationBusinessDay',
    subjectId: payload.businessDayId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const now = await serverNow(transaction);
      const station = await loadStationTimezone(transaction, context.tenantId, context.stationId);
      const businessDate = deriveBusinessDate(now, station.timezone);
      let row = (
        await transaction.execute<{
          id: string;
          business_date: string;
          state: string;
          version: number;
        }>(sql`
          select id, business_date, state, version from app.station_business_days
          where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.businessDayId}
          for update
        `)
      )[0];
      if (!row) {
        try {
          await transaction.execute(sql`
            insert into app.station_business_days (id, tenant_id, station_id, business_date, state, version)
            values (${payload.businessDayId}, ${context.tenantId}, ${context.stationId}, ${businessDate}, 'NOT_STARTED', 0)
          `);
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new AppError(
              'CONFLICT',
              'A business day already exists for this station and date',
            );
          }
          throw error;
        }
        row = {
          id: payload.businessDayId,
          business_date: businessDate,
          state: 'NOT_STARTED',
          version: 0,
        };
      }
      const day = openBusinessDay({
        id: row.id,
        tenantId: context.tenantId,
        stationId: context.stationId,
        date: row.business_date as never,
        state: row.state as 'NOT_STARTED',
        version: Number(row.version),
      });
      await transaction.execute(sql`
        update app.station_business_days set state = 'OPEN', opened_at = ${now}::timestamptz,
          version = version + 1, updated_at = ${now}::timestamptz
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${payload.businessDayId} and version = ${payload.expectedVersion}
      `);
      return {
        result: { businessDayId: day.id, businessDate: day.date },
        after: day,
        event: businessDayOpenedEvent({
          eventId: randomUUID(),
          tenantId: context.tenantId,
          legalEntityId: context.legalEntityId,
          stationId: context.stationId,
          businessDayId: day.id,
          businessDate: day.date,
          openedAt: now,
        }),
      };
    },
  });
}

const openPastBusinessDayPayload = z
  .object({
    commandType: z.literal('OpenPastBusinessDay').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    /** The station-local date being recorded, YYYY-MM-DD. */
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();

/**
 * Open a business day for a date that has already passed, so its figures can be entered after the
 * fact. The day is created OPEN and marked as entered late, with who recorded it and when. The date
 * rules (not today, after go-live, inside the window, owner for older days) live in past-day-rules.
 */
export async function openPastBusinessDayFromRequest(request: Request, input: unknown) {
  const payload = openPastBusinessDayPayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  const ownerLevel = isPermissionGranted({
    actor: context.authority.authorization,
    permissionCode: 'business_day.lock',
    requestedScope: context.scope,
  });
  return executeForecourtCommand({
    context,
    commandType: 'OpenPastBusinessDay',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'StationBusinessDay',
    subjectId: payload.businessDayId,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const now = await serverNow(transaction);
      const station = await loadStationTimezone(transaction, context.tenantId, context.stationId);
      const goLive = (
        await transaction.execute<{ go_live_date: string | null }>(sql`
          select go_live_date from app.stations
          where tenant_id = ${context.tenantId} and id = ${context.stationId}
        `)
      )[0]?.go_live_date;
      const existing = await transaction.execute<{ business_date: string }>(sql`
        select business_date from app.station_business_days
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and business_date = ${payload.businessDate}
      `);
      const refusal = refusePastDay({
        date: payload.businessDate,
        today: deriveBusinessDate(now, station.timezone),
        goLiveDate: goLive ?? null,
        canGoBeyondSupervisorWindow: ownerLevel,
        existingDates: new Set(existing.map((row) => row.business_date)),
      });
      if (refusal) {
        throw new AppError(
          refusal.code === 'ALREADY_EXISTS' ? 'CONFLICT' : 'VALIDATION_FAILED',
          refusal.message,
          { reason: refusal.code },
        );
      }
      try {
        await transaction.execute(sql`
          insert into app.station_business_days
            (id, tenant_id, station_id, business_date, state, version, opened_at,
             entered_late, entered_late_by, entered_late_at)
          values (${payload.businessDayId}, ${context.tenantId}, ${context.stationId},
            ${payload.businessDate}, 'NOT_STARTED', 0, null,
            true, ${context.actor.membershipId}, ${now}::timestamptz)
        `);
        // A day is always created NOT_STARTED and then opened, exactly like a live day.
        await transaction.execute(sql`
          update app.station_business_days set state = 'OPEN', opened_at = ${now}::timestamptz,
            version = version + 1, updated_at = ${now}::timestamptz
          where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
            and id = ${payload.businessDayId} and version = 0
        `);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError(
            'CONFLICT',
            'This day already has a record. Open it from the day list instead.',
            { reason: 'ALREADY_EXISTS' },
          );
        }
        throw error;
      }
      return {
        result: { businessDayId: payload.businessDayId, businessDate: payload.businessDate },
        after: { businessDayId: payload.businessDayId, state: 'OPEN', enteredLate: true },
        event: businessDayOpenedEvent({
          eventId: randomUUID(),
          tenantId: context.tenantId,
          legalEntityId: context.legalEntityId,
          stationId: context.stationId,
          businessDayId: payload.businessDayId,
          businessDate: payload.businessDate as never,
          openedAt: now,
        }),
      };
    },
  });
}

const setGoLivePayload = z
  .object({
    commandType: z.literal('SetStationGoLiveDate').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    /** The first station-local day the station is run in the app, YYYY-MM-DD; null clears it. */
    goLiveDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
  })
  .strict();

/** Owner-level: set the date before which past days cannot be recorded (the station's start in the app). */
export async function setStationGoLiveDateFromRequest(request: Request, input: unknown) {
  const payload = setGoLivePayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  // Opening days is not enough: only owner level may change how far back recording reaches.
  const ownerLevel = isPermissionGranted({
    actor: context.authority.authorization,
    permissionCode: 'business_day.lock',
    requestedScope: context.scope,
  });
  if (!ownerLevel) {
    throw new AppError('FORBIDDEN', 'Only the owner can change the station start date.');
  }
  return executeForecourtCommand({
    context,
    commandType: 'SetStationGoLiveDate',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'Station',
    subjectId: context.stationId,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const now = await serverNow(transaction);
      const station = await loadStationTimezone(transaction, context.tenantId, context.stationId);
      if (
        payload.goLiveDate &&
        (daysBetween(payload.goLiveDate, deriveBusinessDate(now, station.timezone)) ?? 0) < 1
      ) {
        throw new AppError('VALIDATION_FAILED', 'The start date must be before today.', {
          reason: 'NOT_IN_THE_PAST',
        });
      }
      const before = (
        await transaction.execute<{ go_live_date: string | null }>(sql`
          select go_live_date from app.stations
          where tenant_id = ${context.tenantId} and id = ${context.stationId}
        `)
      )[0];
      await transaction.execute(sql`
        update app.stations set go_live_date = ${payload.goLiveDate}, updated_at = now()
        where tenant_id = ${context.tenantId} and id = ${context.stationId}
      `);
      return {
        result: { goLiveDate: payload.goLiveDate },
        before: { goLiveDate: before?.go_live_date ?? null },
        after: { goLiveDate: payload.goLiveDate },
      };
    },
  });
}

const closeBusinessDayPayload = z
  .object({
    commandType: z.literal('CloseBusinessDay').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
    /** Required when the day has no approved reconciliation; kept in the activity log. */
    reasonWithoutReconciliation: z.string().trim().min(5).max(500).optional(),
  })
  .strict();

export async function closeBusinessDayFromRequest(request: Request, input: unknown) {
  const payload = closeBusinessDayPayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'CloseBusinessDay',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'StationBusinessDay',
    subjectId: payload.businessDayId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const rows = await transaction.execute<{
        id: string;
        business_date: string;
        state: string;
        version: number;
      }>(sql`
        select id, business_date, state, version from app.station_business_days
        where tenant_id=${context.tenantId} and station_id=${context.stationId} and id=${payload.businessDayId}
        for update
      `);
      const row = rows[0];
      if (!row) throw new AppError('NOT_FOUND', 'Business day was not found');
      await assertBusinessDayOperationalCompleteness(transaction, context, payload.businessDayId);
      // A day with no shifts at all has nothing to account for; closing it would hide that
      // nobody recorded the day. A day nobody traded is closed by marking its shifts NOT_OPERATED.
      const recorded = await transaction.execute<{ count: number }>(sql`
        select count(*)::int as count from app.shifts
        where tenant_id=${context.tenantId} and station_id=${context.stationId}
          and business_day_id=${payload.businessDayId}
      `);
      if (Number(recorded[0]?.count ?? 0) === 0)
        throw new AppError(
          'CONFLICT',
          'This day has no shifts recorded. Record each shift, or mark it as not operated, before closing the day.',
        );
      // Closing before the reconciliation is approved is allowed, so a station is not stuck when
      // the manager is away, but the person closing must say why and the reason is audited.
      const reconciled = await transaction.execute<{ count: number }>(sql`
        select count(*)::int as count from app.reconciliations
        where tenant_id=${context.tenantId} and station_id=${context.stationId}
          and business_day_id=${payload.businessDayId}
          and state in ('APPROVED','POSTED','LOCKED')
      `);
      const hasReconciliation = Number(reconciled[0]?.count ?? 0) > 0;
      if (!hasReconciliation && !payload.reasonWithoutReconciliation)
        throw new AppError(
          'CONFLICT',
          'This day has no approved reconciliation. Give a reason to close it anyway; the reason is kept in the activity log.',
        );
      const day = {
        id: row.id,
        tenantId: context.tenantId,
        stationId: context.stationId,
        date: row.business_date as never,
        state: row.state as 'OPEN',
        version: Number(row.version),
      };
      const operationsComplete = markOperationsComplete(day);
      const closed = finalizeBusinessDay(operationsComplete);
      const now = await serverNow(transaction);
      await transaction.execute(sql`
        update app.station_business_days set state='OPERATIONS_COMPLETE', version=version+1, updated_at=${now}::timestamptz
        where tenant_id=${context.tenantId} and station_id=${context.stationId} and id=${payload.businessDayId} and version=${payload.expectedVersion}
      `);
      await transaction.execute(sql`
        update app.station_business_days set state='CLOSED', closed_at=${now}::timestamptz, version=version+1, updated_at=${now}::timestamptz
        where tenant_id=${context.tenantId} and station_id=${context.stationId} and id=${payload.businessDayId} and version=${payload.expectedVersion + 1}
      `);
      return {
        result: { businessDayId: closed.id },
        after: hasReconciliation
          ? closed
          : { ...closed, closedWithoutReconciliationReason: payload.reasonWithoutReconciliation },
      };
    },
  });
}

const defineShiftTemplatePayload = z
  .object({
    commandType: z.literal('DefineShiftTemplate').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    shiftTemplateId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
    code: z.string().trim().min(1),
    name: z.string().trim().min(1),
    startTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    /** Configurable per station; never hardcoded in domain logic. */
    durationMinutes: z.number().int().positive(),
    active: z.boolean().optional(),
  })
  .strict();

/**
 * Create or update a station-scoped shift template. Duration is fully
 * configurable per station (default 480 minutes is a seed convention, not a
 * business rule); this command never encodes a fixed clock schedule -- only
 * a duration.
 */
export async function defineShiftTemplateFromRequest(request: Request, input: unknown) {
  const payload = defineShiftTemplatePayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  const active = payload.active ?? true;
  return executeForecourtCommand({
    context,
    commandType: 'DefineShiftTemplate',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'ShiftTemplate',
    subjectId: payload.shiftTemplateId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const stationRows = await transaction.execute<{ id: string }>(sql`
        select id from app.stations
        where tenant_id = ${context.tenantId} and id = ${context.stationId}
        for update
      `);
      if (!stationRows[0])
        throw new AppError('NOT_FOUND', 'The station was not found in this tenant');
      const rows = await transaction.execute<{
        id: string;
        name: string;
        start_time: string | null;
        duration_minutes: number;
        active: boolean;
      }>(sql`
        select id, name, start_time::text, duration_minutes, active from app.shift_templates
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${payload.shiftTemplateId}
        for update
      `);
      const existingTemplate = rows[0];
      if (!existingTemplate) {
        if (payload.expectedVersion !== 0)
          throw new AppError('NOT_FOUND', 'Shift template was not found in this station');
        // The code only has to be unique within the station. A shift that was
        // switched off keeps its code, so if the wanted one is taken the next
        // free "-2", "-3" ... is used instead of failing a plain add. The
        // station row is locked above, so no other change can take it meanwhile.
        const taken = new Set(
          (
            await transaction.execute<{ code: string }>(sql`
              select code from app.shift_templates
              where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
            `)
          ).map((row) => row.code.toUpperCase()),
        );
        let code = payload.code;
        for (let n = 2; taken.has(code.toUpperCase()) && n < 1000; n += 1) {
          code = `${payload.code.slice(0, 28)}-${n}`;
        }
        try {
          await transaction.execute(sql`
            insert into app.shift_templates
              (id, tenant_id, station_id, code, name, start_time, duration_minutes, active, created_by, version)
            values (
              ${payload.shiftTemplateId}, ${context.tenantId}, ${context.stationId},
              ${code}, ${payload.name}, ${payload.startTime ?? null}::time, ${payload.durationMinutes}, ${active},
              ${context.actor.membershipId}, 0
            )
          `);
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new AppError(
              'CONFLICT',
              'That shift could not be added just now. Reload the page and try again.',
            );
          }
          throw error;
        }
      } else {
        // Renaming is always safe. Changing the times or switching a shift off
        // is refused while a shift from this template is still open, so a
        // running shift never has its schedule changed underneath it.
        const normalise = (value: string | null) => (value ? value.slice(0, 5) : null);
        const newStart = payload.startTime
          ? normalise(payload.startTime)
          : normalise(existingTemplate.start_time);
        const retimed =
          newStart !== normalise(existingTemplate.start_time) ||
          payload.durationMinutes !== existingTemplate.duration_minutes;
        const switchedOff = existingTemplate.active && !active;
        if (retimed || switchedOff) {
          const openShifts = await transaction.execute<{ id: string }>(sql`
            select id from app.shifts
            where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
              and shift_template_id = ${payload.shiftTemplateId}
              and state not in ('COMPLETED', 'CANCELLED_BEFORE_START', 'NOT_OPERATED')
            limit 1
          `);
          if (openShifts[0]) {
            throw new AppError(
              'CONFLICT',
              `${existingTemplate.name} is still open. Finish it first, then ${
                switchedOff ? 'turn it off' : 'change its times'
              }.`,
            );
          }
        }
        if (switchedOff) {
          const others = await transaction.execute<{ id: string }>(sql`
            select id from app.shift_templates
            where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
              and id <> ${payload.shiftTemplateId} and active and start_time is not null
            limit 1
          `);
          if (!others[0]) {
            throw new AppError(
              'CONFLICT',
              'A station needs at least one active shift. Add another shift before turning this one off.',
            );
          }
        }
        await transaction.execute(sql`
          update app.shift_templates
          set code = ${payload.code}, name = ${payload.name},
            start_time = coalesce(${payload.startTime ?? null}::time, start_time),
            duration_minutes = ${payload.durationMinutes},
            active = ${active}, updated_at = now(), version = version + 1
          where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
            and id = ${payload.shiftTemplateId} and version = ${payload.expectedVersion}
        `);
      }
      return {
        result: {
          shiftTemplateId: payload.shiftTemplateId,
          durationMinutes: payload.durationMinutes,
          startTime: payload.startTime ?? null,
          active,
        },
      };
    },
  });
}

const activateStationPayload = z
  .object({
    commandType: z.literal('ActivateStation').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
  })
  .strict();

/** Explicit ONBOARDING -> ACTIVE transition, guarded by the station having at least one shift. */
export async function activateStationFromRequest(request: Request, input: unknown) {
  const payload = activateStationPayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'ActivateStation',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'Station',
    subjectId: payload.stationId,
    before: { status: 'ONBOARDING' },
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const stationRows = await transaction.execute<{
        station_status: string;
        tenant_status: string;
        entity_status: string;
        timezone: string;
      }>(sql`
        select station.status as station_status, tenant.status as tenant_status,
          entity.status as entity_status, station.timezone
        from app.stations station
        join app.tenants tenant on tenant.id = station.tenant_id
        join app.legal_entities entity
          on entity.tenant_id = station.tenant_id and entity.id = station.legal_entity_id
        where station.tenant_id = ${context.tenantId} and station.id = ${context.stationId}
        for update of station
      `);
      const station = stationRows[0];
      if (!station) throw new AppError('NOT_FOUND', 'The station was not found in this tenant');
      if (station.station_status !== 'ONBOARDING') {
        throw new AppError('CONFLICT', 'Only an ONBOARDING station can be activated');
      }
      if (station.tenant_status !== 'ACTIVE' || station.entity_status !== 'ACTIVE') {
        throw new AppError('CONFLICT', 'The station tenant and legal entity must be ACTIVE');
      }
      // Read the shifts in a separate statement after taking the station lock.
      // DefineShiftTemplate uses the same lock, so READ COMMITTED gives this query a
      // fresh snapshot after any preceding template edit commits. Each station sets
      // its own shifts; a station only needs at least one to trade.
      const scheduleRows = await transaction.execute<{ shifts: number | string }>(sql`
        select count(*) as shifts
        from app.shift_templates
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and active
      `);
      if (!station.timezone || Number(scheduleRows[0]?.shifts ?? 0) === 0) {
        throw new AppError(
          'CONFLICT',
          'Activation requires at least one active shift and a station time zone',
        );
      }
      // Stock that is in a tank but has no cost cannot be valued, so profit would be wrong from the
      // first day. Going live waits until every opening quantity has a cost (B3).
      const unvalued = await tanksWithUnvaluedOpeningStock(transaction, {
        tenantId: context.tenantId,
        stationId: context.stationId,
      });
      if (unvalued.length > 0) {
        throw new AppError('CONFLICT', describeUnvaluedOpeningStock(unvalued));
      }
      await transaction.execute(sql`
        update app.stations set status = 'ACTIVE', updated_at = now()
        where tenant_id = ${context.tenantId} and id = ${context.stationId}
          and status = 'ONBOARDING'
      `);
      // A company that is starting to trade gets the standard expense categories, so a bill is
      // filed where a person would look for it. Anything it already has is left as it is.
      await ensureDefaultExpenseCategories(transaction, {
        tenantId: context.tenantId,
        createdBy: context.actor.membershipId,
      });
      return {
        result: { stationId: context.stationId, status: 'ACTIVE' as const },
        after: { status: 'ACTIVE' },
      };
    },
  });
}

const shiftLifecyclePayload = z
  .object({
    commandType: z
      .enum(['StartShift', 'CloseMeters', 'CompleteShift', 'MarkNotOperated'])
      .optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    shiftId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
    reason: z.string().trim().min(1).optional(),
    /** Only used by StartShift when the shift does not yet exist; the server
     * derives and validates the BusinessDate from this instant and the
     * station's persisted IANA timezone -- it is never trusted verbatim. */
    plannedStartAt: z.string().datetime().optional(),
    /** Governed by `shiftTemplateId` when present; a caller must not supply
     * both, so a persisted duration is never silently overridden. */
    plannedEndAt: z.string().datetime().optional(),
    /** Station-scoped, active shift template that supplies the planned
     * duration. See `loadShiftTemplate` -- the duration is never trusted
     * from the request once a template governs the shift. */
    shiftTemplateId: z.string().uuid().optional(),
  })
  .strict();
type ShiftLifecycleCommand = 'StartShift' | 'CloseMeters' | 'CompleteShift' | 'MarkNotOperated';

async function runShiftLifecycleCommand(
  request: Request,
  input: unknown,
  commandType: ShiftLifecycleCommand,
) {
  const payload = shiftLifecyclePayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType,
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'Shift',
    subjectId: payload.shiftId,
    expectedVersion: payload.expectedVersion,
    reason: payload.reason,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const dayRows = await transaction.execute<{
        business_date: string;
        state: string;
        entered_late: boolean;
      }>(sql`
        select business_date, state, entered_late from app.station_business_days
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${payload.businessDayId}
        for update
      `);
      const dayRow = dayRows[0];
      if (!dayRow) throw new AppError('NOT_FOUND', 'Business day was not found');
      const lateDay = dayRow.entered_late === true;
      const day = {
        id: payload.businessDayId,
        tenantId: context.tenantId,
        stationId: context.stationId,
        date: dayRow.business_date as never,
        state: dayRow.state as 'OPEN',
        version: 0,
      };

      const shiftRows = await transaction.execute<{
        id: string;
        business_date: string;
        state: string;
        planned_start_at: Date | string;
        planned_end_at: Date | string;
        version: number;
      }>(sql`
        select id, business_date, state, planned_start_at, planned_end_at, version
        from app.shifts
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and business_day_id = ${payload.businessDayId} and id = ${payload.shiftId}
        for update
      `);
      let row = shiftRows[0];

      if (!row) {
        if (commandType !== 'StartShift') throw new AppError('NOT_FOUND', 'Shift was not found');
        if (payload.shiftTemplateId && payload.plannedEndAt)
          throw new AppError(
            'VALIDATION_FAILED',
            'Choose a shift schedule or enter the planned times, not both',
          );
        const station = await loadStationTimezone(transaction, context.tenantId, context.stationId);
        let resolvedPlannedStartAt = payload.plannedStartAt;
        let resolvedPlannedEndAt: string;
        let shiftTemplateStartTime: string | null = null;
        if (payload.shiftTemplateId) {
          const template = await loadShiftTemplate(
            transaction,
            context.tenantId,
            context.stationId,
            payload.shiftTemplateId,
          );
          shiftTemplateStartTime = template.startTime;
          if (station.clockScheduleEnabled && !shiftTemplateStartTime) {
            throw new AppError(
              'VALIDATION_FAILED',
              'The selected shift template must have a scheduled start time',
            );
          }
          if (station.clockScheduleEnabled && shiftTemplateStartTime) {
            const plannedStart = stationLocalToInstant(
              `${dayRow.business_date}T${shiftTemplateStartTime.slice(0, 5)}`,
              station.timezone,
            );
            if (!plannedStart) {
              throw new AppError(
                'VALIDATION_FAILED',
                'The selected shift template has an invalid scheduled start time',
              );
            }
            // The persisted schedule and station timezone are authoritative. A client may
            // display/send a planned start for convenience, but cannot move the shift by
            // changing that request value.
            resolvedPlannedStartAt = plannedStart.toISOString();
          }
          if (!resolvedPlannedStartAt)
            throw new AppError('VALIDATION_FAILED', 'Enter when this shift is planned to start');
          resolvedPlannedEndAt = new Date(
            new Date(resolvedPlannedStartAt).getTime() + template.durationMinutes * 60_000,
          ).toISOString();
        } else if (payload.plannedEndAt) {
          if (!resolvedPlannedStartAt)
            throw new AppError(
              'VALIDATION_FAILED',
              'Enter when this shift is planned to start when no schedule is selected',
            );
          resolvedPlannedEndAt = payload.plannedEndAt;
        } else {
          throw new AppError(
            'VALIDATION_FAILED',
            'Choose a shift schedule or enter the planned start and end times',
          );
        }
        if (!resolvedPlannedStartAt)
          throw new AppError('VALIDATION_FAILED', 'Enter when this shift is planned to start');
        if (new Date(resolvedPlannedEndAt).getTime() <= new Date(resolvedPlannedStartAt).getTime())
          throw new AppError('VALIDATION_FAILED', 'The shift must end after it starts');
        if (
          station.status === 'ACTIVE' &&
          station.clockScheduleEnabled &&
          (!payload.shiftTemplateId || !shiftTemplateStartTime)
        ) {
          throw new AppError(
            'VALIDATION_FAILED',
            'Activated stations require a scheduled shift template',
          );
        }
        if (
          payload.shiftTemplateId &&
          shiftTemplateStartTime &&
          stationClockTime(resolvedPlannedStartAt, station.timezone) !==
            shiftTemplateStartTime.slice(0, 5)
        ) {
          throw new AppError(
            'VALIDATION_FAILED',
            'The planned shift time does not match the selected shift schedule.',
          );
        }
        const derivedBusinessDate = deriveBusinessDate(resolvedPlannedStartAt, station.timezone);
        if (derivedBusinessDate !== dayRow.business_date)
          throw new AppError(
            'INVARIANT_VIOLATION',
            'The shift start instant does not fall within this business day in the station timezone',
          );
        if (payload.shiftTemplateId) {
          // The day row is locked above, so two supervisors cannot both open the same shift.
          const taken = await transaction.execute<{ id: string }>(sql`
            select id from app.shifts
            where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
              and business_day_id = ${payload.businessDayId}
              and shift_template_id = ${payload.shiftTemplateId}
              and state <> 'CANCELLED_BEFORE_START'
            limit 1
          `);
          if (taken.length > 0)
            throw new AppError(
              'CONFLICT',
              'This shift has already been opened for this business day. Open the next shift instead.',
            );
          // A shift can be opened a little before its scheduled start (an overlapping handover),
          // but not hours ahead. Opening late is always allowed.
          if (station.clockScheduleEnabled && shiftTemplateStartTime) {
            const opensAt = shiftOpensAt(resolvedPlannedStartAt);
            if (new Date(await serverNow(transaction)).getTime() < opensAt.getTime())
              throw new AppError(
                'CONFLICT',
                `This shift is scheduled for ${shiftTemplateStartTime.slice(0, 5)}. It can be opened from ${stationClockTime(opensAt.toISOString(), station.timezone)}.`,
              );
          }
        }
        // A shift may be started at any time while no other shift is open. When only finished
        // shifts reach past its scheduled start, it starts when the last of them ended instead.
        if (payload.shiftTemplateId) {
          const template = await loadShiftTemplate(
            transaction,
            context.tenantId,
            context.stationId,
            payload.shiftTemplateId,
          );
          const reach = await transaction.execute<{
            open_count: number;
            last_end: string | null;
          }>(sql`
            select count(*) filter (where s.state <> 'COMPLETED')::int as open_count,
              max(coalesce(s.completed_at, s.planned_end_at))
                filter (where s.state = 'COMPLETED')::text as last_end
            from app.shifts s
            where s.tenant_id = ${context.tenantId} and s.station_id = ${context.stationId}
              and s.id <> ${payload.shiftId}
              and s.state not in ('CANCELLED_BEFORE_START', 'NOT_OPERATED')
              and coalesce(s.opened_at, s.planned_start_at) < ${resolvedPlannedEndAt}::timestamptz
              and ${resolvedPlannedStartAt}::timestamptz < (case when s.state = 'COMPLETED'
                then coalesce(s.completed_at, s.planned_end_at) else s.planned_end_at end)
          `);
          const lastEnd = reach[0]?.last_end ? new Date(reach[0].last_end) : null;
          if (reach[0] && reach[0].open_count === 0 && lastEnd) {
            const slidStart = lastEnd.toISOString();
            if (deriveBusinessDate(slidStart, station.timezone) === dayRow.business_date) {
              resolvedPlannedStartAt = slidStart;
              resolvedPlannedEndAt = new Date(
                lastEnd.getTime() + template.durationMinutes * 60_000,
              ).toISOString();
            }
          }
        }
        // Shifts opened from a template (every real shift) may not overlap another shift.
        const overlapping = payload.shiftTemplateId
          ? await transaction.execute<{ conflict: boolean }>(sql`
              select app.shift_schedule_conflict(
                ${context.tenantId}::uuid, ${context.stationId}::uuid, ${payload.shiftId}::uuid,
                ${resolvedPlannedStartAt}::timestamptz, ${resolvedPlannedEndAt}::timestamptz
              ) as conflict
            `)
          : [];
        if (overlapping[0]?.conflict) {
          // Name the shift in the way, so the person can open it instead of guessing.
          const blocking = await transaction.execute<{
            id: string;
            business_day_id: string;
            state: string;
            business_date: string;
            ends_at: string;
          }>(sql`
            select s.id, s.business_day_id, s.state, s.business_date::text as business_date,
              (case when s.state = 'COMPLETED' then coalesce(s.completed_at, s.planned_end_at)
                else s.planned_end_at end)::text as ends_at
            from app.shifts s
            where s.tenant_id = ${context.tenantId} and s.station_id = ${context.stationId}
              and s.id <> ${payload.shiftId}
              and s.state not in ('CANCELLED_BEFORE_START', 'NOT_OPERATED')
              and coalesce(s.opened_at, s.planned_start_at) < ${resolvedPlannedEndAt}::timestamptz
              and ${resolvedPlannedStartAt}::timestamptz < (case when s.state = 'COMPLETED'
                then coalesce(s.completed_at, s.planned_end_at) else s.planned_end_at end)
            order by s.planned_start_at desc
            limit 1
          `);
          const other = blocking[0];
          throw new AppError(
            'CONFLICT',
            other
              ? other.state === 'COMPLETED'
                ? `The shift of ${new Date(`${other.business_date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })} was closed at ${stationClockTime(new Date(other.ends_at).toISOString(), station.timezone)}, which is after this shift was due to start. A shift cannot overlap another one.`
                : `The shift of ${new Date(`${other.business_date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })} is still open. Close it first, then start this shift.`
              : 'Another shift at this station already covers part of this time. Finish or cancel it first, or pick the shift that follows it.',
            other
              ? {
                  reason: 'SHIFT_OVERLAP',
                  blockingShiftId: other.id,
                  blockingBusinessDayId: other.business_day_id,
                  blockingState: other.state,
                }
              : undefined,
          );
        }
        try {
          await transaction.execute(sql`
            insert into app.shifts
              (id, tenant_id, station_id, business_day_id, state, planned_start_at, planned_end_at, shift_template_id, business_date, version)
            values (
              ${payload.shiftId}, ${context.tenantId}, ${context.stationId}, ${payload.businessDayId},
              'PLANNED', ${resolvedPlannedStartAt}::timestamptz, ${resolvedPlannedEndAt}::timestamptz,
              ${payload.shiftTemplateId ?? null}, ${derivedBusinessDate}, 0
            )
          `);
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new AppError('CONFLICT', 'A shift already exists with this identifier');
          }
          throw error;
        }
        row = {
          id: payload.shiftId,
          business_date: derivedBusinessDate,
          state: 'PLANNED',
          planned_start_at: resolvedPlannedStartAt,
          planned_end_at: resolvedPlannedEndAt,
          version: 0,
        };
      }

      const shift = {
        id: row.id,
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: payload.businessDayId,
        state: row.state as ShiftLifecycleCommand extends never ? never : 'PLANNED',
        plannedStartAt: new Date(row.planned_start_at).toISOString(),
        plannedEndAt: new Date(row.planned_end_at).toISOString(),
        businessDate: row.business_date as never,
        version: Number(row.version),
      };
      if (row.business_date !== dayRow.business_date)
        throw new AppError(
          'INVARIANT_VIOLATION',
          'Shift business date must match its business day',
        );
      if (commandType === 'CloseMeters' && row.state === 'OPEN') {
        await sealMetersFromSavedReadings(
          transaction,
          context,
          payload.businessDayId,
          payload.shiftId,
          lateDay,
        );
      }
      if (commandType === 'CloseMeters' || commandType === 'CompleteShift') {
        await assertShiftMeterCloseCompleteness(
          transaction,
          context,
          payload.businessDayId,
          payload.shiftId,
        );
      }
      const updated =
        commandType === 'StartShift'
          ? startShift(shift, day)
          : commandType === 'CloseMeters'
            ? closeMeters(shift)
            : commandType === 'CompleteShift'
              ? completeShift(shift)
              : markNotOperated(shift, payload.reason!);
      // A day recorded late is stamped from the shift schedule (start when opened, end when closed),
      // so shifts line up and cannot overlap; a live day uses the database clock.
      const now = lateDay
        ? commandType === 'StartShift'
          ? shift.plannedStartAt
          : shift.plannedEndAt
        : await serverNow(transaction);
      const state = updated.state;
      const timestampColumn =
        commandType === 'StartShift'
          ? sql`, opened_at = ${now}::timestamptz`
          : commandType === 'CloseMeters'
            ? sql`, meter_closed_at = ${now}::timestamptz`
            : commandType === 'CompleteShift'
              ? sql`, completed_at = ${now}::timestamptz`
              : sql``;
      await transaction.execute(sql`
        update app.shifts set state = ${state}, version = version + 1 ${timestampColumn}
        ${commandType === 'MarkNotOperated' ? sql`, not_operated_reason = ${payload.reason}` : sql``}
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${payload.shiftId} and version = ${payload.expectedVersion}
      `);
      return {
        result: { shiftId: shift.id, state, businessDate: shift.businessDate },
        after: updated,
        event:
          commandType === 'StartShift'
            ? shiftStartedEvent({
                eventId: randomUUID(),
                tenantId: context.tenantId,
                legalEntityId: context.legalEntityId,
                stationId: context.stationId,
                businessDayId: payload.businessDayId,
                businessDate: shift.businessDate,
                shiftId: shift.id,
                startedAt: now,
              })
            : undefined,
      };
    },
  });
}

export const startShiftFromRequest = (request: Request, input: unknown) =>
  runShiftLifecycleCommand(request, input, 'StartShift');
export const closeMetersFromRequest = (request: Request, input: unknown) =>
  runShiftLifecycleCommand(request, input, 'CloseMeters');
export const completeShiftFromRequest = (request: Request, input: unknown) =>
  runShiftLifecycleCommand(request, input, 'CompleteShift');
export const markNotOperatedFromRequest = (request: Request, input: unknown) =>
  runShiftLifecycleCommand(request, input, 'MarkNotOperated');

const boundaryCommandPayload = z
  .object({
    commandType: z
      .enum([
        'ConfirmBoundary',
        'ConfirmPriceChangeBoundary',
        'ReportMeterUnavailable',
        'ResolveMeterException',
      ])
      .optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    boundaryId: z.string().uuid(),
    nozzleId: z.string().uuid(),
    meterInstallationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    shiftId: z.string().uuid(),
    responsibleAttendantId: z.string().uuid(),
    reason: z.enum([
      'SHIFT_OPEN',
      'SHIFT_CLOSE',
      'PRICE_CHANGE',
      'DELIVERY',
      'METER_RESET',
      'REPLACEMENT',
      'CORRECTION',
    ]),
    readingStatus: z.enum(['AVAILABLE', 'UNAVAILABLE']),
    readingValue: z.string().optional(),
    unavailableReason: z.string().optional(),
    exceptionReason: z.string().optional(),
    exceptionBoundaryId: z.string().uuid().optional(),
    priceChangeId: z.string().uuid().optional(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

export async function confirmBoundaryFromRequest(request: Request, input: unknown) {
  const payload = boundaryCommandPayload.parse(input);
  const commandType = payload.commandType ?? 'ConfirmBoundary';
  const highImpactReasons = new Set(['PRICE_CHANGE', 'METER_RESET', 'REPLACEMENT', 'CORRECTION']);
  if (
    (commandType === 'ConfirmBoundary' ||
      commandType === 'ReportMeterUnavailable' ||
      commandType === 'ResolveMeterException') &&
    highImpactReasons.has(payload.reason)
  ) {
    throw new AppError('FORBIDDEN', 'High-impact meter boundaries require their named command');
  }
  if (commandType === 'ConfirmPriceChangeBoundary') {
    if (payload.reason !== 'PRICE_CHANGE' || !payload.priceChangeId) {
      throw new AppError(
        'VALIDATION_FAILED',
        'Price-change boundary confirmation requires the PRICE_CHANGE reason and priceChangeId',
      );
    }
  } else if (payload.priceChangeId) {
    throw new AppError(
      'FORBIDDEN',
      'Only the named price-change boundary command may supply a price-change target',
    );
  }
  if (commandType === 'ReportMeterUnavailable' && payload.readingStatus !== 'UNAVAILABLE')
    throw new AppError(
      'VALIDATION_FAILED',
      'ReportMeterUnavailable requires an unavailable observation',
    );
  if (commandType === 'ResolveMeterException' && payload.readingStatus !== 'AVAILABLE')
    throw new AppError(
      'VALIDATION_FAILED',
      'ResolveMeterException requires a confirmed available reading',
    );
  if (commandType === 'ResolveMeterException' && !payload.exceptionBoundaryId)
    throw new AppError(
      'VALIDATION_FAILED',
      'ResolveMeterException requires the exact unavailable exception boundary id',
    );
  if (commandType !== 'ResolveMeterException' && payload.exceptionBoundaryId)
    throw new AppError(
      'FORBIDDEN',
      'Only ResolveMeterException may supply an exception boundary id',
    );
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType,
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'MeterBoundary',
    subjectId: payload.boundaryId,
    expectedVersionSubjectId:
      commandType === 'ConfirmPriceChangeBoundary' ? payload.priceChangeId : payload.shiftId,
    expectedVersion: payload.expectedVersion,
    responsibleAttendantId: payload.responsibleAttendantId,
    auditMetadata: {
      nozzleId: payload.nozzleId,
      meterInstallationId: payload.meterInstallationId,
      businessDayId: payload.businessDayId,
      shiftId: payload.shiftId,
      exceptionBoundaryId: payload.exceptionBoundaryId ?? null,
    },
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const contextRows = await transaction.execute<{
        business_date: string;
        day_state: string;
        shift_state: string;
      }>(sql`
        select d.business_date, d.state as day_state, s.state as shift_state
        from app.station_business_days d join app.shifts s
          on s.tenant_id=d.tenant_id and s.station_id=d.station_id and s.business_day_id=d.id
        where d.tenant_id=${context.tenantId} and d.station_id=${context.stationId}
          and d.id=${payload.businessDayId} and s.id=${payload.shiftId}
        for update of d, s
      `);
      const row = contextRows[0];
      if (!row || row.day_state !== 'OPEN' || row.shift_state !== 'OPEN')
        throw new AppError('CONFLICT', 'Boundary capture requires an open business day and shift');
      const now = await serverNow(transaction);
      if (commandType === 'ResolveMeterException') {
        const exception = await transaction.execute<{
          id: string;
          effective_at: Date | string;
        }>(sql`
          select e.id, b.effective_at
          from app.meter_exceptions e
          join app.meter_boundaries b
            on b.tenant_id = e.tenant_id and b.station_id = e.station_id and b.id = e.boundary_id
          where e.tenant_id = ${context.tenantId}
            and e.station_id = ${context.stationId}
            and e.id = ${payload.exceptionBoundaryId}
            and e.nozzle_id = ${payload.nozzleId}
            and e.meter_installation_id = ${payload.meterInstallationId}
            and e.business_day_id = ${payload.businessDayId}
            and e.shift_id = ${payload.shiftId}
            and e.status = 'BLOCKING'
            and b.reading_status = 'UNAVAILABLE'
          for update of b
        `);
        if (!exception[0] || new Date(exception[0].effective_at) >= new Date(now))
          throw new AppError(
            'CONFLICT',
            'The requested meter exception is not part of this exact operational interval',
          );
      }
      const prior = await transaction.execute<BoundaryRow>(sql`
        select * from app.meter_boundaries
        where tenant_id=${context.tenantId} and station_id=${context.stationId}
          and nozzle_id=${payload.nozzleId} and meter_installation_id=${payload.meterInstallationId}
          and reading_status='AVAILABLE'
        order by effective_at desc, id desc limit 1 for update
      `);
      if (commandType === 'ConfirmPriceChangeBoundary') {
        const targetPrice = await transaction.execute<{
          id: string;
          product_id: string;
          effective_from: Date | string;
        }>(sql`
          select id, product_id, effective_from
          from app.selling_prices
          where tenant_id=${context.tenantId}
            and station_id=${context.stationId}
            and id=${payload.priceChangeId}
          for update
        `);
        if (!targetPrice[0]) throw new AppError('NOT_FOUND', 'The price change was not found');
        await transaction.execute(sql`
          select id from app.products
          where tenant_id=${context.tenantId} and id=${targetPrice[0].product_id}
          for update
        `);
        const priceRows = await transaction.execute<{
          id: string;
          product_id: string;
          state: string;
          version: number;
          effective_from: Date | string;
        }>(sql`
          select p.id, p.product_id, p.state, p.version, p.effective_from
          from app.selling_prices p
          join app.nozzles n
            on n.tenant_id = p.tenant_id and n.station_id = p.station_id and n.product_id = p.product_id
          where p.tenant_id = ${context.tenantId}
            and p.station_id = ${context.stationId}
            and p.id = ${payload.priceChangeId}
            and n.id = ${payload.nozzleId}
            and n.status = 'ACTIVE'
          for update of p, n
        `);
        const price = priceRows[0];
        if (!price || price.product_id === undefined) {
          throw new AppError(
            'FORBIDDEN',
            'The price change does not belong to this station/nozzle product',
          );
        }
        if (
          price.state !== 'PENDING_STATION_ACTIVATION' &&
          price.state !== 'BOUNDARIES_IN_PROGRESS'
        ) {
          throw new AppError(
            'CONFLICT',
            'Only the current approved price activation cycle can create boundaries',
          );
        }
        if (Number(price.version) !== payload.expectedVersion) {
          throw new AppError('CONFLICT', 'The price-change version is stale');
        }
        const newerCycles = await transaction.execute<{ id: string }>(sql`
          select id
          from app.selling_prices
          where tenant_id=${context.tenantId}
            and station_id=${context.stationId}
            and product_id=${price.product_id}
            and state in ('APPROVED', 'SCHEDULED', 'PENDING_STATION_ACTIVATION', 'BOUNDARIES_IN_PROGRESS', 'ACTIVE')
            and (effective_from, id) > (${price.effective_from}::timestamptz, ${price.id}::uuid)
          order by effective_from asc, id asc
          limit 1
          for update
        `);
        if (newerCycles.length > 0) {
          throw new AppError(
            'CONFLICT',
            'The price change is superseded by a newer activation cycle',
          );
        }
        const existingBoundary = await transaction.execute<{ id: string }>(sql`
          select id from app.meter_boundaries
          where tenant_id=${context.tenantId} and station_id=${context.stationId}
            and nozzle_id=${payload.nozzleId} and price_change_id=${price.id}
            and reason='PRICE_CHANGE' and reading_status='AVAILABLE'
          limit 1
          for update
        `);
        if (existingBoundary.length > 0) {
          throw new AppError('CONFLICT', 'This nozzle already has a boundary for the price cycle');
        }
      }
      const storedExceptionReason =
        commandType === 'ResolveMeterException'
          ? exceptionResolutionMarker(
              payload.exceptionBoundaryId!,
              payload.exceptionReason ?? payload.reason,
            )
          : payload.exceptionReason;
      const boundary = confirmBoundary({
        id: payload.boundaryId,
        tenantId: context.tenantId,
        stationId: context.stationId,
        nozzleId: payload.nozzleId,
        meterInstallationId: payload.meterInstallationId,
        businessDayId: payload.businessDayId,
        shiftId: payload.shiftId,
        reason: payload.reason,
        reading:
          payload.readingStatus === 'AVAILABLE'
            ? { status: 'AVAILABLE', value: payload.readingValue ?? '' }
            : { status: 'UNAVAILABLE', reason: payload.unavailableReason ?? '' },
        priorSealedReading: prior[0] ? boundaryFromRow(prior[0]).reading : undefined,
        effectiveAt: now,
        confirmedAt: now,
        actor: context.actor,
        responsibleAttendantId: payload.responsibleAttendantId,
        exceptionReason: storedExceptionReason,
        priceChangeId: payload.priceChangeId,
      });
      await transaction.execute(sql`
        insert into app.meter_boundaries
          (id, tenant_id, station_id, nozzle_id, meter_installation_id, business_day_id, shift_id,
           reason, reading_status, reading_value, unavailable_reason, effective_at, confirmed_at,
           confirmed_by, entered_by, attendant_id, on_behalf_of, exception_reason, price_change_id, version)
        values (${boundary.id}, ${boundary.tenantId}, ${boundary.stationId}, ${boundary.nozzleId},
          ${boundary.meterInstallationId}, ${boundary.businessDayId}, ${boundary.shiftId}, ${boundary.reason},
          ${boundary.reading.status}, ${boundary.reading.status === 'AVAILABLE' ? boundary.reading.value : null},
          ${boundary.reading.status === 'UNAVAILABLE' ? boundary.reading.reason : null},
          ${boundary.effectiveAt}::timestamptz, ${boundary.confirmedAt}::timestamptz,
          ${boundary.confirmedBy}, ${boundary.enteredBy}, ${boundary.attendantId}, ${boundary.onBehalfOf ?? null},
          ${boundary.exceptionReason ?? null}, ${boundary.priceChangeId ?? null}, 0)
      `);
      let resolutionId: string | undefined;
      if (commandType === 'ResolveMeterException') {
        resolutionId = await resolveMeterException(
          transaction,
          context,
          payload.exceptionBoundaryId!,
          boundary.id,
          'AVAILABLE_BOUNDARY',
        );
      }
      return {
        result: { boundaryId: boundary.id },
        after: boundary,
        ...(resolutionId
          ? {
              event: meterExceptionResolvedEvent({
                eventId: randomUUID(),
                tenantId: context.tenantId,
                stationId: context.stationId,
                businessDayId: payload.businessDayId,
                shiftId: payload.shiftId,
                exceptionId: payload.exceptionBoundaryId!,
                resolutionId,
                resolutionKind: 'AVAILABLE_BOUNDARY',
                resolutionBoundaryId: boundary.id,
                nozzleId: payload.nozzleId,
                meterInstallationId: payload.meterInstallationId,
                resolvedBy: context.actor.membershipId,
                occurredAt: now,
              }),
            }
          : {}),
        ...(commandType === 'ConfirmPriceChangeBoundary'
          ? {
              event: meterBoundaryCreatedEvent({
                eventId: randomUUID(),
                tenantId: context.tenantId,
                stationId: context.stationId,
                businessDayId: payload.businessDayId,
                shiftId: payload.shiftId,
                boundaryId: boundary.id,
                nozzleId: payload.nozzleId,
                meterInstallationId: payload.meterInstallationId,
                reason: boundary.reason,
                readingStatus: boundary.reading.status,
                ...(boundary.reading.status === 'AVAILABLE'
                  ? { readingValue: boundary.reading.value }
                  : {}),
                priceChangeId: boundary.priceChangeId,
                occurredAt: now,
              }),
            }
          : {}),
      };
    },
  });
}

const resetMeterPayload = z
  .object({
    commandType: z.literal('ResetMeter').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    boundaryId: z.string().uuid(),
    nozzleId: z.string().uuid(),
    meterInstallationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    shiftId: z.string().uuid(),
    responsibleAttendantId: z.string().uuid(),
    readingValue: z.string(),
    reason: z.string().trim().min(1),
    exceptionBoundaryId: z.string().uuid().optional(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

export async function resetMeterFromRequest(request: Request, input: unknown) {
  const payload = resetMeterPayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'ResetMeter',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'MeterInstallation',
    subjectId: payload.meterInstallationId,
    expectedVersion: payload.expectedVersion,
    responsibleAttendantId: payload.responsibleAttendantId,
    reason: payload.reason,
    auditMetadata: {
      nozzleId: payload.nozzleId,
      boundaryId: payload.boundaryId,
      exceptionBoundaryId: payload.exceptionBoundaryId ?? null,
    },
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const rows = await transaction.execute<{
        installation_id: string;
        meter_id: string;
        nozzle_id: string;
        product_id: string;
        installation_version: number;
        day_state: string;
        shift_state: string;
      }>(sql`
        select i.id as installation_id, i.meter_id, i.nozzle_id, n.product_id,
          i.version as installation_version, d.state as day_state, s.state as shift_state
        from app.meter_installations i
        join app.nozzles n on n.tenant_id=i.tenant_id and n.station_id=i.station_id and n.id=i.nozzle_id
        join app.meters m on m.tenant_id=i.tenant_id and m.id=i.meter_id and m.status='ACTIVE'
        join app.station_business_days d on d.tenant_id=i.tenant_id and d.station_id=i.station_id and d.id=${payload.businessDayId}
        join app.shifts s on s.tenant_id=d.tenant_id and s.station_id=d.station_id and s.business_day_id=d.id and s.id=${payload.shiftId}
        where i.tenant_id=${context.tenantId} and i.station_id=${context.stationId}
          and i.id=${payload.meterInstallationId} and i.nozzle_id=${payload.nozzleId}
          and i.effective_to is null
          and not exists (
            select 1 from app.meter_installations current_i
            where current_i.tenant_id=i.tenant_id and current_i.station_id=i.station_id
              and current_i.nozzle_id=i.nozzle_id and current_i.effective_to is null
              and current_i.id <> i.id
          )
          and n.status='ACTIVE'
        for update of i, d, s
      `);
      const row = rows[0];
      if (!row) throw new AppError('NOT_FOUND', 'The meter installation context was not found');
      if (row.day_state !== 'OPEN' || row.shift_state !== 'OPEN')
        throw new AppError('CONFLICT', 'Meter reset requires an open business day and shift');
      let storedExceptionReason = payload.reason;
      if (payload.exceptionBoundaryId) {
        const exception = await transaction.execute<{ id: string }>(sql`
          select e.id
          from app.meter_exceptions e
          join app.meter_boundaries b
            on b.tenant_id=e.tenant_id and b.station_id=e.station_id and b.id=e.boundary_id
          where e.tenant_id = ${context.tenantId}
            and e.station_id = ${context.stationId}
            and e.id = ${payload.exceptionBoundaryId}
            and e.nozzle_id = ${payload.nozzleId}
            and e.meter_installation_id = ${payload.meterInstallationId}
            and e.business_day_id = ${payload.businessDayId}
            and e.shift_id = ${payload.shiftId}
            and e.status = 'BLOCKING'
            and b.reading_status = 'UNAVAILABLE'
          for update of b
        `);
        if (!exception[0])
          throw new AppError('CONFLICT', 'The reset is not linked to the exact meter exception');
        storedExceptionReason = exceptionResolutionMarker(
          payload.exceptionBoundaryId,
          payload.reason,
        );
      }
      const prior = await transaction.execute<BoundaryRow>(sql`
        select * from app.meter_boundaries
        where tenant_id=${context.tenantId} and station_id=${context.stationId}
          and nozzle_id=${payload.nozzleId} and meter_installation_id=${payload.meterInstallationId}
          and reading_status='AVAILABLE'
        order by effective_at desc, id desc limit 1 for update
      `);
      const now = await serverNow(transaction);
      const boundary = confirmBoundary({
        id: payload.boundaryId,
        tenantId: context.tenantId,
        stationId: context.stationId,
        nozzleId: payload.nozzleId,
        meterInstallationId: payload.meterInstallationId,
        businessDayId: payload.businessDayId,
        shiftId: payload.shiftId,
        reason: 'METER_RESET',
        reading: { status: 'AVAILABLE', value: payload.readingValue },
        priorSealedReading: prior[0] ? boundaryFromRow(prior[0]).reading : undefined,
        effectiveAt: now,
        confirmedAt: now,
        actor: context.actor,
        responsibleAttendantId: payload.responsibleAttendantId,
        exceptionReason: storedExceptionReason,
      });
      await transaction.execute(sql`
        insert into app.meter_boundaries
          (id, tenant_id, station_id, nozzle_id, meter_installation_id, business_day_id, shift_id,
           reason, reading_status, reading_value, effective_at, confirmed_at, confirmed_by, entered_by,
           attendant_id, on_behalf_of, exception_reason, version)
        values (${boundary.id}, ${boundary.tenantId}, ${boundary.stationId}, ${boundary.nozzleId},
          ${boundary.meterInstallationId}, ${boundary.businessDayId}, ${boundary.shiftId}, ${boundary.reason},
          'AVAILABLE', ${payload.readingValue}, ${now}::timestamptz, ${now}::timestamptz,
          ${context.actor.membershipId}, ${context.actor.membershipId}, ${boundary.attendantId},
          ${boundary.onBehalfOf ?? null}, ${storedExceptionReason}, 0)
      `);
      if (payload.exceptionBoundaryId) {
        await resolveMeterException(
          transaction,
          context,
          payload.exceptionBoundaryId,
          boundary.id,
          'RESET',
        );
      }
      const advancedInstallation = await transaction.execute<{ id: string }>(sql`
        update app.meter_installations
        set version = version + 1
        where tenant_id = ${context.tenantId}
          and station_id = ${context.stationId}
          and id = ${payload.meterInstallationId}
          and version = ${payload.expectedVersion}
          and effective_to is null
        returning id
      `);
      if (advancedInstallation.length !== 1)
        throw new AppError('CONFLICT', 'The meter installation version became stale during reset');
      return {
        result: { boundaryId: boundary.id },
        after: boundary,
        event: meterBoundaryCreatedEvent({
          eventId: randomUUID(),
          tenantId: context.tenantId,
          stationId: context.stationId,
          businessDayId: payload.businessDayId,
          shiftId: payload.shiftId,
          boundaryId: boundary.id,
          nozzleId: payload.nozzleId,
          meterInstallationId: payload.meterInstallationId,
          reason: 'METER_RESET',
          readingStatus: 'AVAILABLE',
          readingValue: payload.readingValue,
          occurredAt: now,
        }),
      };
    },
  });
}

const replaceMeterPayload = z
  .object({
    commandType: z.literal('ReplaceMeter').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    oldInstallationId: z.string().uuid(),
    oldMeterId: z.string().uuid(),
    newMeterId: z.string().uuid(),
    nozzleId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    shiftId: z.string().uuid(),
    boundaryId: z.string().uuid(),
    responsibleAttendantId: z.string().uuid(),
    openingReading: z.string(),
    reason: z.string().trim().min(1),
    exceptionBoundaryId: z.string().uuid().optional(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

export async function replaceMeterFromRequest(request: Request, input: unknown) {
  const payload = replaceMeterPayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'ReplaceMeter',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'MeterInstallation',
    subjectId: payload.oldInstallationId,
    expectedVersion: payload.expectedVersion,
    responsibleAttendantId: payload.responsibleAttendantId,
    reason: payload.reason,
    auditMetadata: {
      nozzleId: payload.nozzleId,
      newMeterId: payload.newMeterId,
      boundaryId: payload.boundaryId,
      exceptionBoundaryId: payload.exceptionBoundaryId ?? null,
    },
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const rows = await transaction.execute<{
        old_id: string;
        old_meter_id: string;
        old_nozzle_id: string;
        old_version: number;
        effective_from: Date | string;
        product_id: string;
        day_state: string;
        shift_state: string;
        new_meter_status: string | null;
      }>(sql`
        select old_i.id as old_id, old_i.meter_id as old_meter_id, old_i.nozzle_id as old_nozzle_id,
          old_i.version as old_version, old_i.effective_from, n.product_id,
          d.state as day_state, s.state as shift_state, new_m.status as new_meter_status
        from app.meter_installations old_i
        join app.nozzles n on n.tenant_id=old_i.tenant_id and n.station_id=old_i.station_id and n.id=old_i.nozzle_id
        join app.station_business_days d on d.tenant_id=old_i.tenant_id and d.station_id=old_i.station_id and d.id=${payload.businessDayId}
        join app.shifts s on s.tenant_id=d.tenant_id and s.station_id=d.station_id and s.business_day_id=d.id and s.id=${payload.shiftId}
        left join app.meters new_m on new_m.tenant_id=old_i.tenant_id and new_m.id=${payload.newMeterId}
        where old_i.tenant_id=${context.tenantId} and old_i.station_id=${context.stationId}
          and old_i.id=${payload.oldInstallationId} and old_i.nozzle_id=${payload.nozzleId}
          and old_i.meter_id=${payload.oldMeterId} and old_i.effective_to is null
          and not exists (
            select 1 from app.meter_installations current_i
            where current_i.tenant_id=old_i.tenant_id and current_i.station_id=old_i.station_id
              and current_i.nozzle_id=old_i.nozzle_id and current_i.effective_to is null
              and current_i.id <> old_i.id
          )
          and n.status='ACTIVE'
        for update of old_i, d, s
      `);
      const row = rows[0];
      if (!row || !row.new_meter_status)
        throw new AppError('NOT_FOUND', 'The replacement meter context was not found');
      if (row.old_meter_id === payload.newMeterId)
        throw new AppError('VALIDATION_FAILED', 'Replacement requires a different meter');
      if (
        row.new_meter_status !== 'ACTIVE' ||
        row.day_state !== 'OPEN' ||
        row.shift_state !== 'OPEN'
      )
        throw new AppError(
          'CONFLICT',
          'Replacement requires an active new meter and open operations',
        );
      let storedExceptionReason = payload.reason;
      if (payload.exceptionBoundaryId) {
        const exception = await transaction.execute<{ id: string }>(sql`
          select e.id
          from app.meter_exceptions e
          join app.meter_boundaries b
            on b.tenant_id=e.tenant_id and b.station_id=e.station_id and b.id=e.boundary_id
          where e.tenant_id = ${context.tenantId}
            and e.station_id = ${context.stationId}
            and e.id = ${payload.exceptionBoundaryId}
            and e.nozzle_id = ${payload.nozzleId}
            and e.meter_installation_id = ${payload.oldInstallationId}
            and e.business_day_id = ${payload.businessDayId}
            and e.shift_id = ${payload.shiftId}
            and e.status = 'BLOCKING'
            and b.reading_status = 'UNAVAILABLE'
          for update of b
        `);
        if (!exception[0])
          throw new AppError(
            'CONFLICT',
            'The replacement is not linked to the exact meter exception',
          );
        storedExceptionReason = exceptionResolutionMarker(
          payload.exceptionBoundaryId,
          payload.reason,
        );
      }
      const now = await serverNow(transaction);
      const oldInstallation = {
        id: row.old_id,
        tenantId: context.tenantId,
        stationId: context.stationId,
        nozzleId: payload.nozzleId,
        meterId: row.old_meter_id,
        effectiveFrom: new Date(row.effective_from).toISOString(),
        installedBy: context.actor.membershipId,
        version: Number(row.old_version),
      };
      const ended = replaceMeterInstallation(oldInstallation, now, payload.reason);
      const newInstallationId = randomUUID();
      await transaction.execute(sql`
        update app.meter_installations
        set effective_to=${ended.effectiveTo}::timestamptz, replacement_reason=${payload.reason}, version=version+1
        where tenant_id=${context.tenantId} and station_id=${context.stationId}
          and id=${payload.oldInstallationId} and version=${payload.expectedVersion}
      `);
      await transaction.execute(sql`
        insert into app.meter_installations
          (id, tenant_id, station_id, nozzle_id, meter_id, effective_from, installed_by, replacement_reason, version)
        values (${newInstallationId}, ${context.tenantId}, ${context.stationId}, ${payload.nozzleId},
          ${payload.newMeterId}, ${now}::timestamptz, ${context.actor.membershipId}, ${payload.reason}, 0)
      `);
      const boundary = confirmBoundary({
        id: payload.boundaryId,
        tenantId: context.tenantId,
        stationId: context.stationId,
        nozzleId: payload.nozzleId,
        meterInstallationId: newInstallationId,
        businessDayId: payload.businessDayId,
        shiftId: payload.shiftId,
        reason: 'REPLACEMENT',
        reading: { status: 'AVAILABLE', value: payload.openingReading },
        effectiveAt: now,
        confirmedAt: now,
        actor: context.actor,
        responsibleAttendantId: payload.responsibleAttendantId,
        exceptionReason: storedExceptionReason,
      });
      await transaction.execute(sql`
        insert into app.meter_boundaries
          (id, tenant_id, station_id, nozzle_id, meter_installation_id, business_day_id, shift_id,
           reason, reading_status, reading_value, effective_at, confirmed_at, confirmed_by, entered_by,
           attendant_id, on_behalf_of, exception_reason, version)
        values (${boundary.id}, ${context.tenantId}, ${context.stationId}, ${payload.nozzleId}, ${newInstallationId},
          ${payload.businessDayId}, ${payload.shiftId}, 'REPLACEMENT', 'AVAILABLE', ${payload.openingReading},
          ${now}::timestamptz, ${now}::timestamptz, ${context.actor.membershipId}, ${context.actor.membershipId},
          ${boundary.attendantId}, ${boundary.onBehalfOf ?? null}, ${storedExceptionReason}, 0)
      `);
      if (payload.exceptionBoundaryId) {
        await resolveMeterException(
          transaction,
          context,
          payload.exceptionBoundaryId,
          boundary.id,
          'REPLACEMENT',
          {
            replacementInstallationId: newInstallationId,
          },
        );
      }
      return {
        result: {
          oldInstallationId: payload.oldInstallationId,
          newInstallationId,
          boundaryId: boundary.id,
        },
        after: {
          oldInstallationId: payload.oldInstallationId,
          newInstallationId,
          boundaryId: boundary.id,
        },
        event: meterReplacedEvent({
          eventId: randomUUID(),
          tenantId: context.tenantId,
          stationId: context.stationId,
          businessDayId: payload.businessDayId,
          shiftId: payload.shiftId,
          oldInstallationId: payload.oldInstallationId,
          newInstallationId,
          oldMeterId: row.old_meter_id,
          newMeterId: payload.newMeterId,
          nozzleId: payload.nozzleId,
          boundaryId: boundary.id,
          occurredAt: now,
        }),
      };
    },
  });
}

const correctMeterSegmentPayload = z
  .object({
    commandType: z.literal('CorrectMeterSegment').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    sourceSegmentId: z.string().uuid(),
    correctedSegmentId: z.string().uuid(),
    responsibleAttendantId: z.string().uuid(),
    correctedClosingReading: z.string(),
    reason: z.string().trim().min(1),
    exceptionBoundaryId: z.string().uuid().optional(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

export async function correctMeterSegmentFromRequest(request: Request, input: unknown) {
  const payload = correctMeterSegmentPayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'CorrectMeterSegment',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'MeterSegment',
    subjectId: payload.correctedSegmentId,
    expectedVersionSubjectId: payload.sourceSegmentId,
    expectedVersion: payload.expectedVersion,
    responsibleAttendantId: payload.responsibleAttendantId,
    reason: payload.reason,
    auditMetadata: {
      sourceSegmentId: payload.sourceSegmentId,
      exceptionBoundaryId: payload.exceptionBoundaryId ?? null,
    },
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const rows = await transaction.execute<
        SegmentDbRow & {
          business_date: string;
          opening_reason: MeterBoundary['reason'];
          closing_reason: MeterBoundary['reason'];
          opening_nozzle_id: string;
          opening_installation_id: string;
          opening_business_day_id: string;
          opening_shift_id: string;
          opening_effective_at: Date | string;
          closing_nozzle_id: string;
          closing_installation_id: string;
          closing_business_day_id: string;
          closing_shift_id: string;
          closing_effective_at: Date | string;
        }
      >(sql`
        select m.*, d.business_date, ob.reason as opening_reason, cb.reason as closing_reason,
          ob.nozzle_id as opening_nozzle_id, ob.meter_installation_id as opening_installation_id,
          ob.business_day_id as opening_business_day_id, ob.shift_id as opening_shift_id,
          ob.effective_at as opening_effective_at,
          cb.nozzle_id as closing_nozzle_id, cb.meter_installation_id as closing_installation_id,
          cb.business_day_id as closing_business_day_id, cb.shift_id as closing_shift_id,
          cb.effective_at as closing_effective_at
        from app.meter_segments m
        join app.station_business_days d on d.tenant_id=m.tenant_id and d.station_id=m.station_id and d.id=m.business_day_id
        join app.meter_boundaries ob on ob.tenant_id=m.tenant_id and ob.station_id=m.station_id and ob.id=m.opening_boundary_id
        join app.meter_boundaries cb on cb.tenant_id=m.tenant_id and cb.station_id=m.station_id and cb.id=m.closing_boundary_id
        where m.tenant_id=${context.tenantId} and m.station_id=${context.stationId}
          and m.id=${payload.sourceSegmentId} and m.state='SEALED'
          and not exists (
            select 1 from app.meter_segments successor
            where successor.tenant_id=m.tenant_id and successor.station_id=m.station_id
              and (successor.correction_of_segment_id=m.id or successor.reversal_of_segment_id=m.id)
          )
        for update of ob, cb
      `);
      const source = rows[0];
      if (!source)
        throw new AppError('CONFLICT', 'Only an unsuperseded sealed segment can be corrected');
      if (source.correction_of_segment_id || source.reversal_of_segment_id)
        throw new AppError('CONFLICT', 'A correction must target the original sealed segment');
      const openingAt = Date.parse(String(source.opening_effective_at));
      const closingAt = Date.parse(String(source.closing_effective_at));
      const segmentStartAt = Date.parse(String(source.segment_start_at));
      const segmentEndAt = Date.parse(String(source.segment_end_at));
      if (
        source.opening_nozzle_id !== source.nozzle_id ||
        source.closing_nozzle_id !== source.nozzle_id ||
        source.opening_installation_id !== source.meter_installation_id ||
        source.closing_installation_id !== source.meter_installation_id ||
        source.opening_business_day_id !== source.business_day_id ||
        source.closing_business_day_id !== source.business_day_id ||
        source.opening_shift_id !== source.shift_id ||
        source.closing_shift_id !== source.shift_id ||
        !Number.isFinite(openingAt) ||
        !Number.isFinite(closingAt) ||
        !Number.isFinite(segmentStartAt) ||
        !Number.isFinite(segmentEndAt) ||
        openingAt > closingAt ||
        segmentStartAt > segmentEndAt ||
        openingAt > segmentStartAt ||
        closingAt < segmentEndAt
      ) {
        throw new AppError(
          'INVARIANT_VIOLATION',
          'The sealed segment boundary lineage is inconsistent',
        );
      }
      let linkedException: { id: string; effective_at: Date | string } | undefined;
      if (payload.exceptionBoundaryId) {
        const exceptions = await transaction.execute<{
          id: string;
          effective_at: Date | string;
        }>(sql`
          select e.id, b.effective_at
          from app.meter_exceptions e
          join app.meter_boundaries b
            on b.tenant_id=e.tenant_id and b.station_id=e.station_id and b.id=e.boundary_id
          where e.tenant_id=${context.tenantId}
            and e.station_id=${context.stationId}
            and e.id=${payload.exceptionBoundaryId}
            and e.business_day_id=${source.business_day_id}
            and e.shift_id=${source.shift_id}
            and e.nozzle_id=${source.nozzle_id}
            and e.meter_installation_id=${source.meter_installation_id}
            and e.status='BLOCKING'
            and b.reading_status='UNAVAILABLE'
          for update of b
        `);
        linkedException = exceptions[0];
        if (
          !linkedException ||
          new Date(linkedException.effective_at) >= new Date(source.closing_effective_at)
        )
          throw new AppError(
            'CONFLICT',
            'The correction does not resolve the exact earlier meter exception',
          );
      }
      const now = await serverNow(transaction);
      const correctionExceptionReason = linkedException
        ? exceptionResolutionMarker(payload.exceptionBoundaryId!, payload.reason)
        : payload.reason;
      const openingBoundaryId = randomUUID();
      const closingBoundaryId = randomUUID();
      const openingBoundary = confirmBoundary({
        id: openingBoundaryId,
        tenantId: context.tenantId,
        stationId: context.stationId,
        nozzleId: source.nozzle_id,
        meterInstallationId: source.meter_installation_id,
        businessDayId: source.business_day_id,
        shiftId: source.shift_id,
        reason: 'CORRECTION',
        reading: { status: 'AVAILABLE', value: source.opening_reading },
        effectiveAt: new Date(openingAt).toISOString(),
        confirmedAt: now,
        actor: context.actor,
        responsibleAttendantId: payload.responsibleAttendantId,
        exceptionReason: correctionExceptionReason,
      });
      const closingBoundary = confirmBoundary({
        id: closingBoundaryId,
        tenantId: context.tenantId,
        stationId: context.stationId,
        nozzleId: source.nozzle_id,
        meterInstallationId: source.meter_installation_id,
        businessDayId: source.business_day_id,
        shiftId: source.shift_id,
        reason: 'CORRECTION',
        reading: { status: 'AVAILABLE', value: payload.correctedClosingReading },
        effectiveAt: new Date(closingAt).toISOString(),
        confirmedAt: now,
        actor: context.actor,
        responsibleAttendantId: payload.responsibleAttendantId,
        exceptionReason: correctionExceptionReason,
      });
      await transaction.execute(sql`
        insert into app.meter_boundaries
          (id, tenant_id, station_id, nozzle_id, meter_installation_id, business_day_id, shift_id,
           reason, reading_status, reading_value, effective_at, confirmed_at, confirmed_by, entered_by,
           attendant_id, on_behalf_of, exception_reason, version)
        values (${openingBoundary.id}, ${context.tenantId}, ${context.stationId}, ${source.nozzle_id},
          ${source.meter_installation_id}, ${source.business_day_id}, ${source.shift_id}, 'CORRECTION', 'AVAILABLE',
          ${source.opening_reading}, ${openingBoundary.effectiveAt}::timestamptz, ${now}::timestamptz, ${context.actor.membershipId},
          ${context.actor.membershipId}, ${openingBoundary.attendantId}, ${openingBoundary.onBehalfOf ?? null}, ${correctionExceptionReason}, 0),
          (${closingBoundary.id}, ${context.tenantId}, ${context.stationId}, ${source.nozzle_id},
          ${source.meter_installation_id}, ${source.business_day_id}, ${source.shift_id}, 'CORRECTION', 'AVAILABLE',
          ${payload.correctedClosingReading}, ${closingBoundary.effectiveAt}::timestamptz, ${now}::timestamptz, ${context.actor.membershipId},
          ${context.actor.membershipId}, ${closingBoundary.attendantId}, ${closingBoundary.onBehalfOf ?? null}, ${correctionExceptionReason}, 0)
      `);
      const segment = sealMeterSegment({
        id: payload.correctedSegmentId,
        tenantId: context.tenantId,
        stationId: context.stationId,
        nozzleId: source.nozzle_id,
        meterInstallationId: source.meter_installation_id,
        meterId: source.meter_id,
        businessDayId: source.business_day_id,
        shiftId: source.shift_id,
        openingBoundary: {
          ...openingBoundary,
          reading: { status: 'AVAILABLE', value: source.opening_reading },
        },
        closingBoundary,
        productId: source.product_id,
        attendantId: payload.responsibleAttendantId,
        actor: context.actor,
        unitPrice: source.unit_price,
        sellingPriceId: source.selling_price_id ?? undefined,
        currency: source.currency,
        startAt: timestamp(source.segment_start_at)!,
        endAt: timestamp(source.segment_end_at)!,
        sealedAt: now,
        correctionOfSegmentId: source.id,
      });
      await transaction.execute(sql`
        insert into app.meter_segments
          (id, tenant_id, station_id, nozzle_id, meter_installation_id, business_day_id, shift_id,
           opening_boundary_id, closing_boundary_id, product_id, attendant_id, entered_by, on_behalf_of,
           correction_of_segment_id, opening_reading, closing_reading, litres, unit_price, selling_price_id,
           expected_sale_value, currency, boundary_reason, segment_start_at, segment_end_at, sealed_at, state, version, controlled_exception)
        values (${segment.id}, ${segment.tenantId}, ${segment.stationId}, ${segment.nozzleId}, ${segment.meterInstallationId},
          ${segment.businessDayId}, ${segment.shiftId}, ${segment.openingBoundaryId}, ${segment.closingBoundaryId}, ${segment.productId},
          ${segment.attendantId}, ${segment.enteredBy}, ${segment.onBehalfOf ?? null}, ${segment.correctionOfSegmentId},
          ${segment.openingReading}, ${segment.closingReading}, ${segment.litres.toString()}, ${segment.unitPrice.toString()},
          ${segment.sellingPriceId ?? null}, ${segment.expectedSaleValue.amount.toString()}, ${segment.currency},
          ${segment.boundaryReason}, ${segment.startAt}::timestamptz, ${segment.endAt}::timestamptz, ${segment.sealedAt}::timestamptz,
          'OPEN', 0, ${segment.controlledException})
      `);
      const sealed = await transaction.execute(sql`
        select app.seal_meter_segment(${context.tenantId}, ${context.stationId}, ${segment.id}, 0) as id
      `);
      if (sealed.length !== 1 || !sealed[0]?.id)
        throw new AppError('CONFLICT', 'The correction could not be sealed');
      if (linkedException) {
        await resolveMeterException(
          transaction,
          context,
          linkedException.id,
          closingBoundary.id,
          'CORRECTION',
          {
            correctedSegmentId: segment.id,
          },
        );
      }
      return {
        result: { segmentId: segment.id, correctionOfSegmentId: source.id },
        after: { ...segment, version: 1 },
        event: meterSegmentSealedEvent(randomUUID(), segment, {
          legalEntityId: context.legalEntityId,
          businessDate: source.business_date,
          occurredAt: now,
        }),
      };
    },
  });
}

type PriceRow = {
  id: string;
  tenant_id: string;
  station_id: string;
  product_id: string;
  effective_from: Date | string;
  effective_to: Date | string | null;
  unit_price: string;
  currency: 'USD';
  state: SellingPrice['state'];
  requested_by: string;
  approved_by: string | null;
  approved_at: Date | string | null;
  activated_at: Date | string | null;
  version: number | string;
};

function timestamp(value: Date | string | null | undefined): string | undefined {
  if (value == null) return undefined;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function priceFromRow(row: PriceRow): SellingPrice {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    stationId: row.station_id,
    productId: row.product_id,
    effectiveFrom: timestamp(row.effective_from)!,
    ...(timestamp(row.effective_to) ? { effectiveTo: timestamp(row.effective_to) } : {}),
    unitPrice: unitPrice(row.unit_price),
    currency: row.currency,
    state: row.state,
    requestedBy: row.requested_by,
    ...(row.approved_by ? { approvedBy: row.approved_by } : {}),
    ...(timestamp(row.approved_at) ? { approvedAt: timestamp(row.approved_at) } : {}),
    ...(timestamp(row.activated_at) ? { activatedAt: timestamp(row.activated_at) } : {}),
    version: Number(row.version),
  };
}

const priceCommandPayload = z
  .object({
    commandType: z
      .union([
        z.literal('ApprovePriceChange'),
        z.literal('PreparePriceActivation'),
        z.literal('ActivatePriceChange'),
      ])
      .optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    priceId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

type PriceCommandPayload = z.infer<typeof priceCommandPayload>;

async function priceContext(request: Request, payload: { tenantId: string; stationId: string }) {
  return resolveForecourtCommandContext({
    request,
    requestedTenantId: payload.tenantId,
    stationId: payload.stationId,
    loadStation: loadForecourtStation,
  });
}

/** True when this price ends no later than the day the first used price for the fuel began. */
async function endsBeforeEveryUsedPrice(
  transaction: ForecourtTransaction,
  price: {
    id: string;
    tenant_id: string;
    station_id: string;
    product_id: string;
    effective_to: Date | string | null;
  },
): Promise<boolean> {
  if (!price.effective_to) return false;
  const rows = await transaction.execute<{ ok: boolean }>(sql`
    select bool_and(${new Date(price.effective_to).toISOString()}::timestamptz <= effective_from) as ok
    from app.selling_prices
    where tenant_id = ${price.tenant_id} and station_id = ${price.station_id}
      and product_id = ${price.product_id} and id <> ${price.id}
      and state in ('ACTIVE', 'SUPERSEDED')
  `);
  return rows[0]?.ok === true;
}

/** Plain words for the pumps whose meter has not been read for a price change yet. */
async function unreadPumpsMessage(
  transaction: ForecourtTransaction,
  context: { tenantId: string; stationId: string },
  nozzleIds: readonly string[],
): Promise<string> {
  if (nozzleIds.length === 0) {
    return 'This fuel has no pump at this station, so there is nothing to read. Add a pump first.';
  }
  const rows = await transaction.execute<{ pump: string; nozzle: string }>(sql`
    select p.number as pump, n.number as nozzle
    from app.nozzles n
    join app.pumps p on p.tenant_id = n.tenant_id and p.station_id = n.station_id and p.id = n.pump_id
    where n.tenant_id = ${context.tenantId} and n.station_id = ${context.stationId}
      and n.id in (${sql.join(
        nozzleIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
    order by p.number, n.number
  `);
  const names = rows.map((row) => `pump ${row.pump} (nozzle ${row.nozzle})`).join(', ');
  return metersUnreadMessage(names);
}

/** True when no other price for this fuel at this station has ever been in use. */
async function isFirstPriceForProduct(
  transaction: ForecourtTransaction,
  input: { tenantId: string; stationId: string; productId: string; priceId: string },
): Promise<boolean> {
  const rows = await transaction.execute<{ found: number }>(sql`
    select 1 as found from app.selling_prices
    where tenant_id = ${input.tenantId} and station_id = ${input.stationId}
      and product_id = ${input.productId} and id <> ${input.priceId}
      and (state in ('ACTIVE', 'SUPERSEDED') or activated_at is not null)
    limit 1
  `);
  return rows.length === 0;
}

const requestPricePayload = z
  .object({
    commandType: z.literal('RequestPriceChange').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    priceId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

export async function requestPriceChangeFromRequest(request: Request, input: unknown) {
  const payload = requestPricePayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'RequestPriceChange',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'SellingPrice',
    subjectId: payload.priceId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const rows = await transaction.execute<PriceRow>(sql`
        select id, tenant_id, station_id, product_id, effective_from, effective_to,
          unit_price, currency, state, requested_by, approved_by, approved_at, activated_at, version
        from app.selling_prices
        where tenant_id=${context.tenantId} and station_id=${context.stationId} and id=${payload.priceId}
        for update
      `);
      const row = rows[0];
      if (!row) throw new AppError('NOT_FOUND', 'Selling price was not found');
      const updated = requestPriceChange(priceFromRow(row));
      await transaction.execute(sql`
        update app.selling_prices set state='PENDING_APPROVAL', version=version+1
        where tenant_id=${context.tenantId} and station_id=${context.stationId}
          and id=${payload.priceId} and version=${payload.expectedVersion}
      `);
      return { result: { priceId: updated.id }, after: updated };
    },
  });
}

export async function approvePriceChangeFromRequest(request: Request, input: unknown) {
  const payload = priceCommandPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'ApprovePriceChange',
    idempotencyKey,
    requestHash: genericRequestHash(payload),
    subjectType: 'SellingPrice',
    subjectId: payload.priceId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const rows = await transaction.execute<PriceRow>(sql`
        select id, tenant_id, station_id, product_id, effective_from, effective_to,
               unit_price, currency, state, requested_by, approved_by, approved_at,
               activated_at, version
        from app.selling_prices
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.priceId}
        for update
      `);
      const price = rows[0];
      if (!price) throw new AppError('NOT_FOUND', 'Selling price was not found');
      const updated = approvePriceChange(
        priceFromRow(price),
        context.actor,
        await serverNow(transaction),
        await hasAlternateApprover(transaction, {
          tenantId: context.tenantId,
          stationId: context.stationId,
          excludeMembershipId: price.requested_by,
        }),
      );
      await transaction.execute(sql`
        update app.selling_prices
        set state = 'APPROVED', approved_by = ${updated.approvedBy}, approved_at = ${updated.approvedAt}::timestamptz,
            version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.priceId}
          and version = ${payload.expectedVersion}
      `);
      return { result: { priceId: updated.id }, after: updated };
    },
  });
}

export async function activatePriceChangeFromRequest(request: Request, input: unknown) {
  const payload = priceCommandPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'ActivatePriceChange',
    idempotencyKey,
    requestHash: genericRequestHash(payload),
    subjectType: 'SellingPrice',
    subjectId: payload.priceId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const rows = await transaction.execute<PriceRow>(sql`
        select id, tenant_id, station_id, product_id, effective_from, effective_to,
               unit_price, currency, state, requested_by, approved_by, approved_at,
               activated_at, version
        from app.selling_prices
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.priceId}
        for update
      `);
      const price = rows[0];
      if (!price) throw new AppError('NOT_FOUND', 'Selling price was not found');
      const now = await serverNow(transaction);
      if (
        price.state !== 'PENDING_STATION_ACTIVATION' &&
        price.state !== 'BOUNDARIES_IN_PROGRESS'
      ) {
        throw new AppError('CONFLICT', `ActivatePriceChange is not allowed from ${price.state}`);
      }
      // A meter boundary pins the old price to the litres sold before a change. The first price
      // for a fuel at a station has no earlier price to pin, so it needs no meter readings.
      const firstPrice = await isFirstPriceForProduct(transaction, {
        tenantId: context.tenantId,
        stationId: context.stationId,
        productId: price.product_id,
        priceId: price.id,
      });
      // A price that ends where the first price began fills in the days before it. Nothing was
      // sold at any other price in that time, so it needs no meter readings either.
      const fillsEarlierDays = !firstPrice && (await endsBeforeEveryUsedPrice(transaction, price));
      if (!firstPrice && !fillsEarlierDays) {
        const boundaries = await loadPriceActivationBoundaries(transaction, {
          tenantId: context.tenantId,
          stationId: context.stationId,
          productId: price.product_id,
          priceId: price.id,
        });
        if (boundaries.length === 0 || boundaries.some((boundary) => boundary.state !== 'SEALED')) {
          throw new AppError(
            'CONFLICT',
            await unreadPumpsMessage(
              transaction,
              context,
              boundaries.filter((boundary) => boundary.state !== 'SEALED').map((b) => b.id),
            ),
          );
        }
      }
      const requiresBoundaryPhase = price.state === 'PENDING_STATION_ACTIVATION';
      if (requiresBoundaryPhase) {
        await transaction.execute(sql`
          update app.selling_prices
          set state = 'BOUNDARIES_IN_PROGRESS', version = version + 1
          where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.priceId}
            and version = ${payload.expectedVersion}
        `);
      }
      // The new price starts when the first pump meter was read for this change, and the price it
      // replaces ends at that same instant. The pump-by-pump meter segments keep each pump's litres exact.
      const previous = await transaction.execute<{ id: string; effective_from: Date | string }>(sql`
        select id, effective_from from app.selling_prices
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and product_id = ${price.product_id} and state = 'ACTIVE' and effective_to is null
          and id <> ${price.id}
        for update
      `);
      let effectiveFrom = timestamp(price.effective_from)!;
      if (fillsEarlierDays) {
        // Keeps the dates it was drafted with; the price now in use is not touched.
      } else if (previous[0]) {
        const cutoverRows = await transaction.execute<{
          cutover: Date | string | null;
          lastClose: Date | string | null;
        }>(sql`
          select min(b.effective_at) as cutover,
                 max((select p.effective_at from app.meter_boundaries p
                      where p.tenant_id = b.tenant_id and p.station_id = b.station_id
                        and p.nozzle_id = b.nozzle_id and p.reading_status = 'AVAILABLE'
                        and (p.effective_at, p.id) < (b.effective_at, b.id)
                      order by p.effective_at desc, p.id desc limit 1)) as "lastClose"
          from app.meter_boundaries b
          where b.tenant_id = ${context.tenantId} and b.station_id = ${context.stationId}
            and b.price_change_id = ${price.id} and b.reason = 'PRICE_CHANGE'
            and b.reading_status = 'AVAILABLE'
        `);
        const lastClose = timestamp(cutoverRows[0]?.lastClose);
        const cutover = timestamp(cutoverRows[0]?.cutover);
        if (!cutover)
          throw new AppError('CONFLICT', 'The pump readings for this change were not found');
        if (lastClose && new Date(lastClose) > new Date(cutover)) {
          throw new AppError(
            'CONFLICT',
            'Read every pump before switching the price: one pump was read after the first switch reading',
          );
        }
        if (new Date(cutover) <= new Date(previous[0].effective_from)) {
          throw new AppError(
            'CONFLICT',
            'The pump readings are dated before the price now in use started',
          );
        }
        await transaction.execute(sql`
          update app.selling_prices set effective_to = ${cutover}::timestamptz
          where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
            and id = ${previous[0].id}
        `);
        effectiveFrom = cutover;
      } else if (!price.effective_to) {
        // The first price for a fuel has no earlier price, so nothing was sold at another price.
        // Start it at the beginning of the station's day (and of a shift still open from the
        // day before), so a station set up part-way through the day can run that day's shift: a shift
        // needs a price that was in force when it started. A price with its own end date is left
        // exactly as it was drafted.
        const earliest = await transaction.execute<{ startAt: Date | string | null }>(sql`
          select least(
                   (date_trunc('day', ${effectiveFrom}::timestamptz at time zone st.timezone)
                      at time zone st.timezone),
                   -- The station start date, when one is set: days from then on can be recorded.
                   -- ...but never earlier than 01 Jan 2026, the oldest day anything can be recorded.
                   ((case when st.go_live_date is null then null
                          else greatest(st.go_live_date::date, ${RECORDING_FLOOR_DATE}::date) end)
                      ::timestamp at time zone st.timezone),
                   (select min(planned_start_at) from app.shifts
                    where tenant_id = st.tenant_id and station_id = st.id
                      and state in ('PLANNED','OPEN')
                      and planned_start_at >= ${effectiveFrom}::timestamptz - interval '1 day')
                 ) as "startAt"
          from app.stations st
          where st.tenant_id = ${context.tenantId} and st.id = ${context.stationId}
        `);
        const startAt = timestamp(earliest[0]?.startAt);
        if (startAt && new Date(startAt) < new Date(effectiveFrom)) effectiveFrom = startAt;
      }
      const updated: SellingPrice = {
        ...priceFromRow(price),
        effectiveFrom,
        state: 'ACTIVE',
        activatedAt: now,
        version: Number(price.version) + (requiresBoundaryPhase ? 2 : 1),
      };
      await transaction.execute(sql`
        update app.selling_prices
        set state = 'ACTIVE', activated_at = ${now}::timestamptz, version = version + 1,
            effective_from = ${effectiveFrom}::timestamptz
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.priceId}
          and version = ${payload.expectedVersion + (requiresBoundaryPhase ? 1 : 0)}
      `);
      return {
        result: { priceId: updated.id },
        event: priceBoundaryActivatedEvent({
          eventId: randomUUID(),
          tenantId: updated.tenantId,
          stationId: updated.stationId,
          priceId: updated.id,
          productId: updated.productId,
          effectiveFrom: updated.effectiveFrom,
          unitPrice: updated.unitPrice.toString(),
          currency: updated.currency,
        }),
        after: updated,
      };
    },
  });
}

export async function preparePriceActivationFromRequest(request: Request, input: unknown) {
  const payload = priceCommandPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'PreparePriceActivation',
    idempotencyKey,
    requestHash: genericRequestHash(payload),
    subjectType: 'SellingPrice',
    subjectId: payload.priceId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const rows = await transaction.execute<PriceRow>(sql`
        select id, tenant_id, station_id, product_id, effective_from, effective_to,
               unit_price, currency, state, requested_by, approved_by, approved_at,
               activated_at, version
        from app.selling_prices
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.priceId}
        for update
      `);
      const price = rows[0];
      if (!price) throw new AppError('NOT_FOUND', 'Selling price was not found');
      const updated = preparePriceActivation(
        priceFromRow(price),
        context.actor,
        await serverNow(transaction),
      );
      await transaction.execute(sql`
        update app.selling_prices
        set state = 'PENDING_STATION_ACTIVATION', version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.priceId}
          and version = ${payload.expectedVersion}
      `);
      return { result: { priceId: updated.id }, after: updated };
    },
  });
}

const declarationPayload = z
  .object({
    id: z.string().uuid().optional(),
    category: z.enum([
      'CASH',
      'ELECTRONIC',
      'CUSTOMER_ACCOUNT',
      'PREPAID',
      'BENEFIT_INTERNAL',
      'OTHER',
    ]),
    amount: refineMaxMoney(z.string(), '250.00', 0),
    reason: z.string().optional(),
  })
  .strict();

/**
 * The persisted JSONB shape the `validate_reconciliation_revision_payload`
 * trigger checks: a flat numeric `amount` string and a sibling `currency`
 * field, not the nested `Money` value object the domain layer uses for exact
 * decimal arithmetic.
 */
function serializeDeclarationsForStorage(declarations: readonly PaymentDeclaration[]) {
  return declarations.map((declaration) => ({
    id: declaration.id,
    category: declaration.category,
    amount: declaration.amount.amount.toString(),
    currency: declaration.amount.currency,
    declaredBy: declaration.declaredBy,
    ...(declaration.declaredFor ? { declaredFor: declaration.declaredFor } : {}),
    ...(declaration.reason ? { reason: declaration.reason } : {}),
  }));
}

const submitReconciliationPayload = z
  .object({
    commandType: z.literal('SubmitReconciliation').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    revisionId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
    declarations: z.array(declarationPayload),
    responsibleAttendantId: z.string().uuid().optional(),
    explanation: z.string().optional(),
  })
  .strict();

type SegmentDbRow = {
  id: string;
  tenant_id: string;
  station_id: string;
  nozzle_id: string;
  meter_installation_id: string;
  meter_id: string;
  business_day_id: string;
  business_date: string;
  shift_id: string;
  opening_boundary_id: string;
  closing_boundary_id: string;
  product_id: string;
  attendant_id: string;
  entered_by: string;
  on_behalf_of: string | null;
  opening_reading: string;
  closing_reading: string;
  litres: string;
  unit_price: string;
  expected_sale_value: string;
  currency: 'USD';
  boundary_reason: MeterBoundary['reason'];
  segment_start_at: Date | string;
  segment_end_at: Date | string;
  sealed_at: Date | string;
  controlled_exception: boolean;
  correction_of_segment_id: string | null;
  reversal_of_segment_id: string | null;
  selling_price_id: string | null;
};

function segmentFromRow(row: SegmentDbRow): MeterSegment {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    stationId: row.station_id,
    nozzleId: row.nozzle_id,
    meterInstallationId: row.meter_installation_id,
    meterId: row.meter_id,
    businessDayId: row.business_day_id,
    businessDate: row.business_date as never,
    shiftId: row.shift_id,
    openingBoundaryId: row.opening_boundary_id,
    closingBoundaryId: row.closing_boundary_id,
    productId: row.product_id,
    attendantId: row.attendant_id,
    enteredBy: row.entered_by,
    ...(row.on_behalf_of ? { onBehalfOf: row.on_behalf_of } : {}),
    openingReading: row.opening_reading,
    closingReading: row.closing_reading,
    litres: litres(row.litres),
    unitPrice: unitPrice(row.unit_price),
    currency: row.currency,
    expectedSaleValue: money(row.expected_sale_value, row.currency),
    openingBoundaryReason: 'SHIFT_OPEN',
    boundaryReason: row.boundary_reason,
    startAt: timestamp(row.segment_start_at)!,
    endAt: timestamp(row.segment_end_at)!,
    sealedAt: timestamp(row.sealed_at)!,
    controlledException: row.controlled_exception,
    ...(row.correction_of_segment_id
      ? { correctionOfSegmentId: row.correction_of_segment_id }
      : {}),
    ...(row.reversal_of_segment_id ? { reversalOfSegmentId: row.reversal_of_segment_id } : {}),
    ...(row.selling_price_id ? { sellingPriceId: row.selling_price_id } : {}),
    version: 1,
  };
}

export async function submitReconciliationFromRequest(request: Request, input: unknown) {
  const payload = submitReconciliationPayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'SubmitReconciliation',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'ReconciliationRevision',
    subjectId: payload.revisionId,
    expectedVersion: payload.expectedVersion,
    responsibleAttendantId: payload.responsibleAttendantId,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const row = await loadRevision(transaction, context, payload.revisionId);
      await assertBusinessDayOperationalCompleteness(transaction, context, row.business_day_id);
      const segments = await transaction.execute<SegmentDbRow>(sql`
        select m.*, d.business_date
        from app.shifts s
        join app.station_business_days d
          on d.tenant_id=s.tenant_id and d.station_id=s.station_id and d.id=s.business_day_id
        cross join lateral app.effective_meter_segments_for_shift(
          s.tenant_id, s.station_id, s.business_day_id, s.id
        ) m
        where s.tenant_id=${context.tenantId} and s.station_id=${context.stationId}
          and s.business_day_id=${row.business_day_id} and s.state='COMPLETED'
        order by m.id
      `);
      const computed = calculateReconciliation({
        id: row.id,
        reconciliationId: row.reconciliation_id,
        revision: Number(row.revision),
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: row.business_day_id,
        businessDate: row.business_date,
        segments: segments.map(segmentFromRow),
        declarations: payload.declarations.map((declaration) => ({
          id: declaration.id ?? randomUUID(),
          category: declaration.category,
          amount: money(declaration.amount, 'USD'),
          declaredBy: context.actor.membershipId,
          ...(payload.responsibleAttendantId
            ? { declaredFor: payload.responsibleAttendantId }
            : {}),
          ...(declaration.reason ? { reason: declaration.reason } : {}),
        })),
        policy: { warningThreshold: '1.00', blockingThreshold: '5.00' },
        sourceRevisionId: row.source_revision_id ?? undefined,
        correctionOfRevisionId: row.correction_of_revision_id ?? undefined,
        sourceShiftIds: [...new Set(segments.map((segment) => segment.shift_id))],
      });
      const submitted = submitReconciliation(computed, context.actor, payload.explanation);
      const now = await serverNow(transaction);
      await transaction.execute(sql`
        update app.reconciliation_revisions set state='SUBMITTED', expected_sales=${submitted.expectedSales.amount.toString()},
          accounted_sales=${submitted.accountedSales.amount.toString()}, variance=${submitted.variance.amount.toString()},
          variance_classification=${submitted.varianceClassification}, variance_explanation=${submitted.varianceExplanation ?? null},
          declarations=${JSON.stringify(serializeDeclarationsForStorage(submitted.declarations))}::jsonb, source_segment_ids=${JSON.stringify(submitted.sourceSegmentIds)}::jsonb,
          source_shift_ids=${JSON.stringify(submitted.sourceShiftIds)}::jsonb, submitted_by=${submitted.submittedBy}, submitted_at=${now}::timestamptz,
          version=version+1
        where tenant_id=${context.tenantId} and station_id=${context.stationId} and id=${payload.revisionId} and version=${payload.expectedVersion}
      `);
      await transaction.execute(sql`
        update app.reconciliations set state = 'SUBMITTED', version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${row.reconciliation_id} and state = 'READY'
      `);
      // Routing a submitted revision into management review has no distinct human
      // actor or permission in this domain (see domain.ts requestReconciliationApproval,
      // which takes no actor) -- it is a system-derived advancement, so it is folded
      // into SubmitReconciliation rather than exposed as a separate command.
      const routed = requestReconciliationApproval(submitted);
      await transaction.execute(sql`
        update app.reconciliation_revisions set state = 'PENDING_APPROVAL', version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${payload.revisionId} and version = ${payload.expectedVersion + 1}
      `);
      await transaction.execute(sql`
        update app.reconciliations set state = 'PENDING_APPROVAL', version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${row.reconciliation_id} and state = 'SUBMITTED'
      `);
      return { result: { revisionId: routed.id }, after: routed };
    },
  });
}

const createReconciliationPayload = z
  .object({
    commandType: z.literal('CreateReconciliation').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    reconciliationId: z.string().uuid(),
    revisionId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

export async function createReconciliationFromRequest(request: Request, input: unknown) {
  const payload = createReconciliationPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'CreateReconciliation',
    idempotencyKey,
    requestHash: genericRequestHash(payload),
    subjectType: 'Reconciliation',
    subjectId: payload.reconciliationId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    auditMetadata: { businessDayId: payload.businessDayId },
    execute: async (transaction) => {
      const days = await transaction.execute<{ id: string; business_date: string; state: string }>(
        sql`
          select id, business_date, state from app.station_business_days
          where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.businessDayId}
          for update
        `,
      );
      const day = days[0];
      if (!day) throw new AppError('NOT_FOUND', 'Business day was not found');
      if (day.state === 'NOT_STARTED')
        throw new AppError('CONFLICT', 'The business day has not been opened');
      if (day.state === 'LOCKED')
        throw new AppError(
          'CONFLICT',
          'The business day is already locked and cannot be reconciled',
        );
      await assertBusinessDayOperationalCompleteness(transaction, context, payload.businessDayId);
      const existing = await transaction.execute<{ id: string }>(sql`
        select id from app.reconciliations
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and business_day_id = ${payload.businessDayId}
      `);
      if (existing[0] && existing[0].id !== payload.reconciliationId) {
        throw new AppError('CONFLICT', 'A reconciliation already exists for this business day');
      }
      try {
        await transaction.execute(sql`
          insert into app.reconciliations (id, tenant_id, station_id, business_day_id, state)
          values (${payload.reconciliationId}, ${context.tenantId}, ${context.stationId}, ${payload.businessDayId}, 'DRAFT')
        `);
      } catch (error) {
        if (isUniqueViolation(error))
          throw new AppError('CONFLICT', 'A reconciliation already exists for this business day');
        throw error;
      }
      await transaction.execute(sql`
        update app.reconciliations set state = 'READY', version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${payload.reconciliationId} and version = 0
      `);
      const segments = await transaction.execute<SegmentDbRow>(sql`
        select m.*, d.business_date
        from app.shifts s
        join app.station_business_days d
          on d.tenant_id = s.tenant_id and d.station_id = s.station_id and d.id = s.business_day_id
        cross join lateral app.effective_meter_segments_for_shift(
          s.tenant_id, s.station_id, s.business_day_id, s.id
        ) m
        where s.tenant_id = ${context.tenantId} and s.station_id = ${context.stationId}
          and s.business_day_id = ${payload.businessDayId} and s.state = 'COMPLETED'
        order by m.id
      `);
      const computed = calculateReconciliation({
        id: payload.revisionId,
        reconciliationId: payload.reconciliationId,
        revision: 1,
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: payload.businessDayId,
        businessDate: day.business_date,
        segments: segments.map(segmentFromRow),
        declarations: [],
        policy: { warningThreshold: '1.00', blockingThreshold: '5.00' },
        sourceShiftIds: [...new Set(segments.map((segment) => segment.shift_id))],
      });
      try {
        await transaction.execute(sql`
          insert into app.reconciliation_revisions
            (id, tenant_id, station_id, reconciliation_id, revision, state, expected_sales, accounted_sales, variance,
             currency, variance_classification, declarations, source_segment_ids, source_shift_ids, version)
          values (${payload.revisionId}, ${context.tenantId}, ${context.stationId}, ${payload.reconciliationId}, 1, 'READY',
            ${computed.expectedSales.amount.toString()}, ${computed.accountedSales.amount.toString()}, ${computed.variance.amount.toString()},
            'USD', ${computed.varianceClassification}, ${JSON.stringify(computed.declarations)}::jsonb,
            ${JSON.stringify(computed.sourceSegmentIds)}::jsonb, ${JSON.stringify(computed.sourceShiftIds)}::jsonb, 0)
        `);
      } catch (error) {
        if (isUniqueViolation(error))
          throw new AppError(
            'CONFLICT',
            'A reconciliation revision already exists with this identifier',
          );
        throw error;
      }
      return {
        result: {
          reconciliationId: payload.reconciliationId,
          revisionId: payload.revisionId,
          businessDate: day.business_date,
        },
        after: computed,
      };
    },
  });
}

const returnReconciliationPayload = z
  .object({
    commandType: z.literal('ReturnReconciliation').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    revisionId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
    reason: z.string().trim().min(1),
  })
  .strict();

export async function returnReconciliationFromRequest(request: Request, input: unknown) {
  const payload = returnReconciliationPayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'ReturnReconciliation',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'ReconciliationRevision',
    subjectId: payload.revisionId,
    expectedVersion: payload.expectedVersion,
    reason: payload.reason,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const row = await loadRevision(transaction, context, payload.revisionId);
      const returned = returnReconciliation(revisionFromRow(row), payload.reason);
      await transaction.execute(sql`
        update app.reconciliation_revisions set state='RETURNED', variance_explanation=${returned.varianceExplanation}, version=version+1
        where tenant_id=${context.tenantId} and station_id=${context.stationId} and id=${payload.revisionId} and version=${payload.expectedVersion}
      `);
      return { result: { revisionId: returned.id }, after: returned };
    },
  });
}

const correctedRevisionPayload = z
  .object({
    commandType: z.literal('CreateCorrectedReconciliationRevision').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    sourceRevisionId: z.string().uuid(),
    revisionId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
    reason: z.string().trim().min(1),
  })
  .strict();

export async function createCorrectedReconciliationRevisionFromRequest(
  request: Request,
  input: unknown,
) {
  const payload = correctedRevisionPayload.parse(input);
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'CreateCorrectedReconciliationRevision',
    idempotencyKey: key,
    requestHash: genericRequestHash(payload),
    subjectType: 'ReconciliationRevision',
    subjectId: payload.revisionId,
    expectedVersionSubjectId: payload.sourceRevisionId,
    expectedVersion: payload.expectedVersion,
    reason: payload.reason,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const source = await loadRevision(transaction, context, payload.sourceRevisionId);
      if (source.state !== 'RETURNED')
        throw new AppError('CONFLICT', 'Only a returned revision can be corrected');
      const parent = await transaction.execute<{
        id: string;
        current_revision_id: string | null;
      }>(sql`
        select c.id,
          (select r.id from app.reconciliation_revisions r
           where r.tenant_id = c.tenant_id and r.station_id = c.station_id
             and r.reconciliation_id = c.id
           order by r.revision desc limit 1) as current_revision_id
        from app.reconciliations c
        where c.tenant_id = ${context.tenantId}
          and c.station_id = ${context.stationId}
          and c.id = ${source.reconciliation_id}
        for update
      `);
      if (!parent[0] || parent[0].current_revision_id !== source.id) {
        throw new AppError('CONFLICT', 'The returned revision is no longer the current revision');
      }
      const next = await transaction.execute<{ revision: number }>(sql`
        select coalesce(max(revision), 0) + 1 as revision
        from app.reconciliation_revisions
        where tenant_id = ${context.tenantId}
          and station_id = ${context.stationId}
          and reconciliation_id = ${source.reconciliation_id}
      `);
      await transaction.execute(sql`
        insert into app.reconciliation_revisions
          (id, tenant_id, station_id, reconciliation_id, revision, state, expected_sales, accounted_sales, variance,
           currency, variance_classification, variance_explanation, declarations, source_segment_ids, source_shift_ids,
           source_revision_id, correction_of_revision_id, version)
        values (${payload.revisionId}, ${context.tenantId}, ${context.stationId}, ${source.reconciliation_id}, ${Number(next[0]!.revision)}, 'READY',
          ${source.expected_sales}, ${source.accounted_sales}, ${source.variance}, ${source.currency}, ${source.variance_classification},
          ${payload.reason}, ${JSON.stringify(source.declarations)}::jsonb, ${JSON.stringify(source.source_segment_ids)}::jsonb,
          ${JSON.stringify(source.source_shift_ids)}::jsonb, ${source.id}, ${source.id}, 0)
      `);
      const now = await serverNow(transaction);
      return {
        result: { revisionId: payload.revisionId, revision: Number(next[0]!.revision) },
        after: { revision: Number(next[0]!.revision), sourceRevisionId: source.id },
        event: reconciliationRevisionCorrectedEvent({
          eventId: randomUUID(),
          tenantId: context.tenantId,
          legalEntityId: context.legalEntityId,
          stationId: context.stationId,
          businessDate: source.business_date,
          reconciliationId: source.reconciliation_id,
          revisionId: payload.revisionId,
          revision: Number(next[0]!.revision),
          sourceRevisionId: source.id,
          correctionOfRevisionId: source.id,
          state: 'READY',
          occurredAt: now,
        }),
      };
    },
  });
}

const reconciliationCommandPayload = z
  .object({
    commandType: z
      .union([
        z.literal('ApproveReconciliation'),
        z.literal('PostReconciliation'),
        z.literal('LockReconciliation'),
      ])
      .optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    revisionId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

type ReconciliationRow = {
  id: string;
  reconciliation_id: string;
  revision: number;
  tenant_id: string;
  station_id: string;
  business_day_id: string;
  business_date: string;
  state: ReconciliationRevision['state'];
  expected_sales: string;
  accounted_sales: string;
  variance: string;
  currency: 'USD';
  variance_classification: ReconciliationRevision['varianceClassification'];
  variance_explanation: string | null;
  declarations: unknown;
  source_segment_ids: unknown;
  source_shift_ids: unknown;
  source_revision_id: string | null;
  correction_of_revision_id: string | null;
  submitted_by: string | null;
  approved_by: string | null;
  approved_at: Date | string | null;
  posted_by: string | null;
  posted_at: Date | string | null;
  locked_by: string | null;
  locked_at: Date | string | null;
};

function stringArray(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
}

function declarations(value: unknown, currency: 'USD') {
  if (!Array.isArray(value))
    throw new AppError('VALIDATION_FAILED', 'Declarations must be an array');
  return value.map((item) => {
    if (!item || typeof item !== 'object')
      throw new AppError('VALIDATION_FAILED', 'Invalid declaration snapshot');
    const row = item as Record<string, unknown>;
    const category = row.category;
    const declaredBy = row.declaredBy;
    const amount = row.amount;
    if (
      typeof category !== 'string' ||
      typeof declaredBy !== 'string' ||
      typeof amount !== 'string'
    ) {
      throw new AppError('VALIDATION_FAILED', 'Invalid declaration snapshot');
    }
    return {
      id: typeof row.id === 'string' ? row.id : `${category}:${declaredBy}`,
      category: category as ReconciliationPaymentCategory,
      amount: money(amount, currency),
      declaredBy,
      ...(typeof row.declaredFor === 'string' ? { declaredFor: row.declaredFor } : {}),
      ...(typeof row.reason === 'string' ? { reason: row.reason } : {}),
    };
  });
}

function revisionFromRow(row: ReconciliationRow): ReconciliationRevision {
  return {
    id: row.id,
    reconciliationId: row.reconciliation_id,
    revision: Number(row.revision),
    tenantId: row.tenant_id,
    stationId: row.station_id,
    businessDayId: row.business_day_id,
    state: row.state,
    expectedSales: money(row.expected_sales, row.currency),
    declarations: declarations(row.declarations, row.currency),
    accountedSales: money(row.accounted_sales, row.currency),
    variance: money(row.variance, row.currency),
    varianceClassification: row.variance_classification,
    ...(row.variance_explanation ? { varianceExplanation: row.variance_explanation } : {}),
    ...(row.submitted_by ? { submittedBy: row.submitted_by } : {}),
    ...(row.approved_by ? { approvedBy: row.approved_by } : {}),
    ...(timestamp(row.approved_at) ? { approvedAt: timestamp(row.approved_at) } : {}),
    ...(row.posted_by ? { postedBy: row.posted_by } : {}),
    ...(row.posted_at ? { postedAt: timestamp(row.posted_at) } : {}),
    ...(row.locked_by ? { lockedBy: row.locked_by } : {}),
    ...(row.locked_at ? { lockedAt: timestamp(row.locked_at) } : {}),
    sourceSegmentIds: stringArray(row.source_segment_ids),
    sourceShiftIds: stringArray(row.source_shift_ids),
    ...(row.source_revision_id ? { sourceRevisionId: row.source_revision_id } : {}),
    ...(row.correction_of_revision_id
      ? { correctionOfRevisionId: row.correction_of_revision_id }
      : {}),
  };
}

async function loadRevision(
  transaction: Parameters<Parameters<import('../../platform/db').Database['transaction']>[0]>[0],
  context: Awaited<ReturnType<typeof priceContext>>,
  revisionId: string,
) {
  const rows = await transaction.execute<ReconciliationRow>(sql`
    select r.id, r.reconciliation_id, r.revision, r.tenant_id, r.station_id, c.business_day_id,
           d.business_date, r.state, r.expected_sales, r.accounted_sales, r.variance, r.currency,
           r.variance_classification, r.variance_explanation, r.declarations, r.source_segment_ids,
           r.source_shift_ids, r.source_revision_id, r.correction_of_revision_id, r.submitted_by,
           r.approved_by, r.approved_at, r.posted_by, r.posted_at, r.locked_by, r.locked_at
    from app.reconciliation_revisions r
    join app.reconciliations c on c.tenant_id = r.tenant_id and c.station_id = r.station_id and c.id = r.reconciliation_id
    join app.station_business_days d on d.tenant_id = c.tenant_id and d.station_id = c.station_id and d.id = c.business_day_id
    where r.tenant_id = ${context.tenantId} and r.station_id = ${context.stationId} and r.id = ${revisionId}
    for update of r, c, d
  `);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'Reconciliation revision was not found');
  return row;
}

export async function approveReconciliationFromRequest(request: Request, input: unknown) {
  const payload = reconciliationCommandPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'ApproveReconciliation',
    idempotencyKey,
    requestHash: genericRequestHash(payload),
    subjectType: 'ReconciliationRevision',
    subjectId: payload.revisionId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const row = await loadRevision(transaction, context, payload.revisionId);
      await assertReconciliationSourceCompleteness(
        transaction,
        context,
        row.business_day_id,
        row.source_segment_ids,
        row.source_shift_ids,
      );
      const now = await serverNow(transaction);
      const revision = approveReconciliation(revisionFromRow(row), context.actor, now);
      await transaction.execute(sql`
        update app.reconciliation_revisions
        set state = 'APPROVED', approved_by = ${revision.approvedBy}, approved_at = ${revision.approvedAt}::timestamptz, version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.revisionId} and version = ${payload.expectedVersion}
      `);
      await transaction.execute(sql`
        update app.reconciliations set state = 'APPROVED', version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${row.reconciliation_id} and state = 'PENDING_APPROVAL'
      `);
      return {
        result: { revisionId: revision.id },
        event: reconciliationApprovedEvent(randomUUID(), revision, {
          legalEntityId: context.legalEntityId,
          businessDate: row.business_date,
          occurredAt: now,
        }),
        after: revision,
      };
    },
  });
}

export async function postReconciliationFromRequest(request: Request, input: unknown) {
  const payload = reconciliationCommandPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'PostReconciliation',
    idempotencyKey,
    requestHash: genericRequestHash(payload),
    subjectType: 'ReconciliationRevision',
    subjectId: payload.revisionId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const row = await loadRevision(transaction, context, payload.revisionId);
      await assertReconciliationSourceCompleteness(
        transaction,
        context,
        row.business_day_id,
        row.source_segment_ids,
        row.source_shift_ids,
      );
      const now = await serverNow(transaction);
      const revision = postReconciliation(revisionFromRow(row), context.actor, now);
      await transaction.execute(sql`
        update app.reconciliation_revisions
        set state = 'POSTED', posted_by = ${revision.postedBy}, posted_at = ${revision.postedAt}::timestamptz, version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.revisionId} and version = ${payload.expectedVersion}
      `);
      await transaction.execute(sql`
        update app.reconciliations set state = 'POSTED', version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${row.reconciliation_id} and state = 'APPROVED'
      `);
      return {
        result: { revisionId: revision.id },
        event: reconciliationPostedEvent(randomUUID(), revision, {
          legalEntityId: context.legalEntityId,
          businessDate: row.business_date,
          occurredAt: now,
        }),
        after: revision,
      };
    },
  });
}

export async function lockReconciliationFromRequest(request: Request, input: unknown) {
  const payload = reconciliationCommandPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'LockReconciliation',
    idempotencyKey,
    requestHash: genericRequestHash(payload),
    subjectType: 'ReconciliationRevision',
    subjectId: payload.revisionId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    execute: async (transaction) => {
      const row = await loadRevision(transaction, context, payload.revisionId);
      const revision = lockReconciliation(
        revisionFromRow(row),
        context.actor,
        await serverNow(transaction),
      );
      await transaction.execute(sql`
        update app.reconciliation_revisions
        set state = 'LOCKED', locked_by = ${revision.lockedBy}, locked_at = ${revision.lockedAt}::timestamptz, version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.revisionId} and version = ${payload.expectedVersion}
      `);
      await transaction.execute(sql`
        update app.reconciliations set state = 'LOCKED', version = version + 1
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId}
          and id = ${row.reconciliation_id} and state = 'POSTED'
      `);
      return { result: { revisionId: revision.id }, after: revision };
    },
  });
}

const businessDayLockPayload = z
  .object({
    commandType: z.literal('LockBusinessDay').optional(),
    tenantId: z.string().uuid(),
    stationId: z.string().uuid(),
    businessDayId: z.string().uuid(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

export async function lockBusinessDayFromRequest(request: Request, input: unknown) {
  const payload = businessDayLockPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');
  const context = await priceContext(request, payload);
  return executeForecourtCommand({
    context,
    commandType: 'LockBusinessDay',
    idempotencyKey,
    requestHash: genericRequestHash(payload),
    subjectType: 'StationBusinessDay',
    subjectId: payload.businessDayId,
    expectedVersion: payload.expectedVersion,
    ports: databaseForecourtPorts(),
    auditMetadata: { businessDayId: payload.businessDayId },
    execute: async (transaction) => {
      const rows = await transaction.execute<{
        id: string;
        business_date: string;
        state: string;
        version: number;
      }>(sql`
        select id, business_date, state, version
        from app.station_business_days
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.businessDayId}
        for update
      `);
      const row = rows[0];
      if (!row) throw new AppError('NOT_FOUND', 'Business day was not found');
      const blockers = await readLockBlockers(transaction, {
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: payload.businessDayId,
      });
      if (blockers.reason)
        throw new AppError('CONFLICT', `This day cannot be locked yet. ${blockers.reason}`);
      await assertBusinessDayOperationalCompleteness(transaction, context, payload.businessDayId);
      const posted = await transaction.execute<{
        id: string;
        state: string;
        variance_classification: string;
        source_segment_ids: unknown;
        source_shift_ids: unknown;
      }>(sql`
        select r.id, r.state, r.variance_classification, r.source_segment_ids, r.source_shift_ids
        from app.reconciliation_revisions r
        join app.reconciliations c on c.tenant_id=r.tenant_id and c.station_id=r.station_id and c.id=r.reconciliation_id
        where r.tenant_id=${context.tenantId} and r.station_id=${context.stationId}
          and c.business_day_id=${payload.businessDayId}
        order by r.revision desc limit 1 for update of r, c
      `);
      if (posted.length !== 1 || !['POSTED', 'LOCKED'].includes(posted[0]!.state))
        throw new AppError(
          'CONFLICT',
          'The exact authoritative reconciliation revision must be POSTED before locking',
        );
      await assertReconciliationSourceCompleteness(
        transaction,
        context,
        payload.businessDayId,
        posted[0]!.source_segment_ids,
        posted[0]!.source_shift_ids,
      );
      if (posted[0]!.variance_classification === 'BLOCKING')
        throw new AppError(
          'CONFLICT',
          'A blocking reconciliation variance prevents business-day locking',
        );
      const day = lockBusinessDay({
        id: row.id,
        tenantId: context.tenantId,
        stationId: context.stationId,
        date: row.business_date as never,
        state: row.state as 'CLOSED',
        version: Number(row.version),
      });
      const now = await serverNow(transaction);
      await transaction.execute(sql`
        update app.station_business_days set state = 'LOCKED', version = version + 1, updated_at = ${now}::timestamptz
        where tenant_id = ${context.tenantId} and station_id = ${context.stationId} and id = ${payload.businessDayId}
          and version = ${payload.expectedVersion}
      `);
      return {
        result: { businessDayId: day.id },
        event: businessDayLockedEvent({
          eventId: randomUUID(),
          tenantId: context.tenantId,
          stationId: context.stationId,
          businessDayId: day.id,
          businessDate: row.business_date,
          lockedAt: now,
          legalEntityId: context.legalEntityId,
          occurredAt: now,
        }),
        after: day,
      };
    },
  });
}

function boundaryFromRow(row: BoundaryRow): MeterBoundary {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    stationId: row.station_id,
    nozzleId: row.nozzle_id,
    meterInstallationId: row.meter_installation_id,
    businessDayId: row.business_day_id,
    shiftId: row.shift_id,
    reason: row.reason,
    reading:
      row.reading_status === 'AVAILABLE'
        ? { status: 'AVAILABLE', value: row.reading_value ?? '' }
        : { status: 'UNAVAILABLE', reason: row.unavailable_reason ?? '' },
    effectiveAt: timestamp(row.effective_at)!,
    confirmedAt: timestamp(row.confirmed_at)!,
    confirmedBy: row.confirmed_by,
    enteredBy: row.entered_by,
    attendantId: row.attendant_id,
    ...(row.on_behalf_of ? { onBehalfOf: row.on_behalf_of } : {}),
    ...(row.exception_reason ? { exceptionReason: row.exception_reason } : {}),
    ...(row.price_change_id ? { priceChangeId: row.price_change_id } : {}),
    version: row.version,
  };
}

/**
 * The production HTTP command seam. The operation is fixed by the route and
 * the server-owned policy, while all authoritative reads and the mutation use
 * one concrete tenant transaction and the durable A3 ports.
 */
export async function sealMeterSegmentFromRequest(
  request: Request,
  input: unknown,
): Promise<{ segmentId: string; eventId: string }> {
  const payload = sealSegmentPayload.parse(input);
  const idempotencyKey = request.headers.get('idempotency-key')?.trim();
  if (!idempotencyKey) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key is required');

  const context = await resolveForecourtCommandContext({
    request,
    requestedTenantId: payload.tenantId,
    stationId: payload.stationId,
    loadStation: loadForecourtStation,
  });

  const ports = databaseForecourtPorts();
  return executeForecourtCommand({
    context,
    commandType: 'SealSegment',
    idempotencyKey,
    requestHash: requestHash(payload),
    subjectType: 'MeterSegment',
    subjectId: payload.segmentId,
    responsibleAttendantId: payload.responsibleAttendantId,
    auditMetadata: {
      meterInstallationId: payload.meterInstallationId,
      nozzleId: payload.nozzleId,
      businessDayId: payload.businessDayId,
      shiftId: payload.shiftId,
    },
    expectedVersion: payload.expectedVersion,
    ports,
    execute: async (transaction) => {
      const rows = await transaction.execute<{
        business_day_id: string;
        business_date: string;
        business_day_state: string;
        shift_id: string;
        shift_business_date: string;
        shift_state: string;
        planned_start_at: Date | string;
        planned_end_at: Date | string;
        installation_id: string;
        nozzle_id: string;
        meter_id: string;
        installation_version: number;
        nozzle_station_id: string;
        product_id: string;
        opening_boundary_id: string;
        opening_version: number;
        closing_boundary_id: string;
        closing_version: number;
      }>(sql`
        select
          d.id as business_day_id, d.business_date, d.state as business_day_state,
          s.id as shift_id, s.business_date as shift_business_date, s.state as shift_state,
          s.planned_start_at, s.planned_end_at,
          i.id as installation_id, i.nozzle_id, i.meter_id, i.version as installation_version,
          n.station_id as nozzle_station_id, n.product_id,
          ob.id as opening_boundary_id, ob.version as opening_version,
          cb.id as closing_boundary_id, cb.version as closing_version
        from app.station_business_days d
        join app.shifts s on s.tenant_id = d.tenant_id and s.station_id = d.station_id and s.business_day_id = d.id
        join app.meter_installations i on i.tenant_id = d.tenant_id and i.station_id = d.station_id
        join app.nozzles n on n.tenant_id = i.tenant_id and n.station_id = i.station_id and n.id = i.nozzle_id
        join app.meters m on m.tenant_id = i.tenant_id and m.id = i.meter_id
        join app.meter_boundaries ob on ob.tenant_id = d.tenant_id and ob.station_id = d.station_id and ob.id = ${payload.openingBoundaryId}
        join app.meter_boundaries cb on cb.tenant_id = d.tenant_id and cb.station_id = d.station_id and cb.id = ${payload.closingBoundaryId}
        where d.tenant_id = ${context.tenantId}
          and d.station_id = ${context.stationId}
          and d.id = ${payload.businessDayId}
          and s.id = ${payload.shiftId}
          and i.id = ${payload.meterInstallationId}
          and n.status = 'ACTIVE'
          and m.status = 'ACTIVE'
          and i.effective_from <= ${payload.startAt}::timestamptz
          and (i.effective_to is null or i.effective_to > ${payload.endAt}::timestamptz)
          and n.id = ${payload.nozzleId}
          and n.product_id = ${payload.productId}
          and ob.business_day_id = d.id and ob.shift_id = s.id
          and cb.business_day_id = d.id and cb.shift_id = s.id
        order by d.id, s.id, i.id, ob.id, cb.id
        for update of d, s, i, n, ob, cb
      `);
      const row = rows[0];
      if (!row)
        throw new AppError('NOT_FOUND', 'The meter segment operational context was not found');
      if (row.business_day_state !== 'OPEN' || row.shift_state !== 'OPEN') {
        throw new AppError('CONFLICT', 'Meter segments require an open business day and shift');
      }
      if (row.business_date !== row.shift_business_date) {
        throw new AppError('INVARIANT_VIOLATION', 'Business day and shift dates must agree');
      }
      if (
        Date.parse(payload.startAt) < Date.parse(String(row.planned_start_at)) ||
        Date.parse(payload.endAt) > Date.parse(String(row.planned_end_at))
      ) {
        throw new AppError(
          'INVARIANT_VIOLATION',
          'Meter segment times must belong to the authoritative shift interval',
        );
      }

      const boundaryRows = await transaction.execute<BoundaryRow>(sql`
        select * from app.meter_boundaries
        where tenant_id = ${context.tenantId}
          and station_id = ${context.stationId}
          and id in (${sql.join([sql`${payload.openingBoundaryId}`, sql`${payload.closingBoundaryId}`], sql`, `)})
        order by effective_at, id
        for update
      `);
      const opening = boundaryRows.find((boundary) => boundary.id === payload.openingBoundaryId);
      const closing = boundaryRows.find((boundary) => boundary.id === payload.closingBoundaryId);
      if (!opening || !closing) throw new AppError('NOT_FOUND', 'Meter boundaries were not found');
      const latestBoundary = await transaction.execute<{ id: string }>(sql`
        select id from app.meter_boundaries
        where tenant_id=${context.tenantId} and station_id=${context.stationId}
          and nozzle_id=${payload.nozzleId} and meter_installation_id=${payload.meterInstallationId}
          and business_day_id=${payload.businessDayId} and shift_id=${payload.shiftId}
          and reading_status='AVAILABLE'
          and effective_at <= ${opening.effective_at}::timestamptz
        order by effective_at desc, id desc limit 1
        for update
      `);
      if (latestBoundary[0] && latestBoundary[0].id !== opening.id)
        throw new AppError(
          'CONFLICT',
          'The segment opening boundary is stale; use the latest sealed boundary',
        );

      const activePrice = await transaction.execute<{
        id: string;
        unit_price: string;
        currency: 'USD';
      }>(
        sql`
        select id, unit_price, currency
        from app.selling_prices
        where tenant_id = ${context.tenantId}
          and station_id = ${context.stationId}
          and product_id = ${payload.productId}
          and state = 'ACTIVE'
          and effective_from <= ${payload.startAt}::timestamptz
          and (effective_to is null or effective_to >= ${payload.endAt}::timestamptz)
        order by effective_from desc
        limit 1
        for update
      `,
      );
      const price = activePrice[0];
      if (!price)
        throw new AppError('CONFLICT', 'No active selling price covers the meter segment');

      const sealTimestamp = await serverNow(transaction);
      const segment = sealMeterSegment({
        id: payload.segmentId,
        tenantId: context.tenantId,
        stationId: context.stationId,
        nozzleId: payload.nozzleId,
        meterInstallationId: payload.meterInstallationId,
        meterId: row.meter_id,
        businessDayId: payload.businessDayId,
        shiftId: payload.shiftId,
        openingBoundary: boundaryFromRow(opening),
        closingBoundary: boundaryFromRow(closing),
        productId: payload.productId,
        attendantId: payload.responsibleAttendantId,
        actor: context.actor,
        unitPrice: price.unit_price,
        sellingPriceId: price.id,
        currency: price.currency,
        startAt: payload.startAt,
        endAt: payload.endAt,
        sealedAt: sealTimestamp,
      });
      const insertValues: typeof meterSegments.$inferInsert = {
        id: segment.id,
        tenantId: segment.tenantId,
        stationId: segment.stationId,
        nozzleId: segment.nozzleId,
        meterInstallationId: segment.meterInstallationId,
        businessDayId: segment.businessDayId,
        shiftId: segment.shiftId,
        openingBoundaryId: segment.openingBoundaryId,
        closingBoundaryId: segment.closingBoundaryId,
        productId: segment.productId,
        attendantId: segment.attendantId,
        enteredBy: segment.enteredBy,
        onBehalfOf: segment.onBehalfOf,
        correctionOfSegmentId: segment.correctionOfSegmentId,
        reversalOfSegmentId: segment.reversalOfSegmentId,
        openingReading: segment.openingReading,
        closingReading: segment.closingReading,
        litres: segment.litres.toString(),
        unitPrice: segment.unitPrice.toString(),
        sellingPriceId: segment.sellingPriceId,
        expectedSaleValue: segment.expectedSaleValue.amount.toString(),
        currency: segment.currency,
        boundaryReason: segment.boundaryReason,
        segmentStartAt: new Date(segment.startAt),
        segmentEndAt: new Date(segment.endAt),
        sealedAt: new Date(segment.sealedAt),
        state: 'OPEN',
        version: 0,
      };
      await transaction.insert(meterSegments).values(insertValues).onConflictDoNothing({
        target: meterSegments.id,
      });
      const sealed = await transaction.execute(sql`
        select app.seal_meter_segment(
          ${context.tenantId},
          ${context.stationId},
          ${payload.segmentId},
          ${payload.expectedVersion}
        ) as id
      `);
      if (sealed.length !== 1 || !sealed[0]?.id) {
        throw new AppError('CONFLICT', 'The meter segment could not be sealed exactly once');
      }
      await transaction.execute(sql`
        update app.meter_installations
        set version = version + 1
        where tenant_id = ${context.tenantId}
          and station_id = ${context.stationId}
          and id = ${payload.meterInstallationId}
      `);
      const eventId = randomUUID();
      return {
        result: { segmentId: segment.id, eventId },
        event: meterSegmentSealedEvent(eventId, segment, {
          legalEntityId: context.legalEntityId,
          businessDate: row.business_date,
          occurredAt: sealTimestamp,
        }),
        after: { ...segment, version: 1 },
      };
    },
  });
}
