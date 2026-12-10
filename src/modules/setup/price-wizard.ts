import { formatBusinessDate, formatUnitPriceText } from '@/design-system/formatters';
import { deriveBusinessDate } from '@/platform/domain/business-time';
import { RECORDING_FLOOR_DATE } from '@/platform/domain/recording-floor';
import { checkNewPrice } from '@/modules/forecourt/price-change-state';

import type { ConfigurationSetupOverview, SetupPrice } from './contracts';
import { planPriceAdvance } from './guided-setup';
import { STAND_IN_PREFIX, type StagedChange } from './staged-changes';

/**
 * The rules of the price wizard (#249): the new price of one fuel in one question, then a check
 * screen that says in plain words what will happen. Pure, so the screen only draws what these
 * decide. The change is not saved here; it joins the list of waiting changes like every other.
 */
export type PriceStep = 'price' | 'when' | 'review';

/** `now`: use the price as soon as it is saved. `later`: save it approved and start it by hand. */
export type PriceStart = 'now' | 'later';

/** The questions, in order. "When" is asked only of a person who may take the price all the way. */
export function priceSteps(asksWhen = false): readonly PriceStep[] {
  return asksWhen ? ['price', 'when', 'review'] : ['price', 'review'];
}

export type UnitWord = 'litre' | 'kilogram';

/** `L` or `kg`, for a price written as `US$1.50/L`. */
export const unitSymbol = (word: UnitWord): 'L' | 'kg' => (word === 'kilogram' ? 'kg' : 'L');

/** The price in use for this fuel, if it has one. */
export function currentPrice(data: ConfigurationSetupOverview, productId: string) {
  return (data.prices ?? []).find((p) => p.productId === productId && p.state === 'ACTIVE') ?? null;
}

/** A price already on its way (saved, waiting for approval, approved but not started). */
export function waitingPrices(
  data: ConfigurationSetupOverview,
  productId: string,
): readonly SetupPrice[] {
  return (data.prices ?? []).filter(
    (p) =>
      p.productId === productId &&
      p.state !== 'ACTIVE' &&
      p.state !== 'SUPERSEDED' &&
      p.state !== 'CANCELLED',
  );
}

/** The states a waiting price can be cancelled from: it has not started, and no reading is taken. */
const CANCELLABLE = ['PENDING_APPROVAL', 'APPROVED', 'PENDING_STATION_ACTIVATION'];

/** Whether this person may cancel a waiting price in this state (owners and managers, who approve). */
export function canCancelPrice(state: string, caps: { priceApprove: boolean }): boolean {
  return caps.priceApprove && CANCELLABLE.includes(state);
}

/** The body that cancels one waiting price. */
export function cancelPriceBody(input: { tenantId: string; stationId: string; priceId: string }) {
  return {
    commandType: 'CancelPriceChange',
    tenantId: input.tenantId,
    stationId: input.stationId,
    priceId: input.priceId,
  };
}

/** Checks the typed price; returns the exact value to save, or the sentence to show. */
export function checkPrice(
  raw: string,
  current: string | null,
  word: UnitWord,
): { ok: true; value: string } | { ok: false; message: string } {
  return checkNewPrice(raw, current, word === 'kilogram' ? 'KILOGRAMS' : 'LITRES');
}

/** "US$1.50/L", or the plain words for a fuel with no price yet. */
export function priceText(value: string | null | undefined, word: UnitWord): string {
  return value ? formatUnitPriceText(value, unitSymbol(word)) : 'No price yet';
}

type Capabilities = ConfigurationSetupOverview['capabilities'];

/** True when this person may take a new price all the way to "in use", so "now or later" is theirs to pick. */
export function canChooseStart(caps: Capabilities): boolean {
  const { commands } = planPriceAdvance('DRAFT', caps);
  return commands[commands.length - 1] === 'ActivatePriceChange';
}

/**
 * The steps taken when the new price is saved. "Later" stops once the price is approved, so it
 * waits on the screen with a button that starts it.
 */
export function planPriceCommands(caps: Capabilities, start: PriceStart = 'now') {
  const { commands } = planPriceAdvance('DRAFT', caps);
  if (start === 'now' || !canChooseStart(caps)) return commands;
  return commands.filter(
    (command) => command !== 'PreparePriceActivation' && command !== 'ActivatePriceChange',
  );
}

/** What happens to the new price once the changes are saved, from what this person may do. */
export function outcomeSentence(
  caps: Capabilities,
  state: string = 'DRAFT',
  backdated = false,
  start: PriceStart = 'now',
): string {
  const { commands } =
    state === 'DRAFT'
      ? { commands: planPriceCommands(caps, start) }
      : planPriceAdvance(state, caps);
  const last = commands[commands.length - 1];
  if (last === 'ActivatePriceChange') {
    return backdated
      ? 'It is used for the days from the start date on, once you save. Days already recorded at another price are not changed.'
      : 'It is used for sales as soon as you save.';
  }
  if (last === 'PreparePriceActivation') {
    return 'It is approved and ready. Someone with the right to start prices starts it.';
  }
  if (last === 'ApprovePriceChange') {
    return 'It is sent for approval and approved. It is not used for sales until it is started.';
  }
  if (last === 'RequestPriceChange') {
    return 'It is sent for approval. A manager approves it before it is used for sales.';
  }
  return 'It is saved, but not sent for approval yet.';
}

let counter = 0;
const nextId = (): string => `price-${Date.now().toString(36)}-${(counter += 1).toString(36)}`;

/**
 * The waiting changes for a new price: the price itself, then as many approval steps as this
 * person may take. The second change points at the first through a stand-in id, which the save
 * swaps for the real one.
 */
export function planPriceChange(input: {
  tenantId: string;
  stationId: string;
  productId: string;
  /** The exact value from `checkPrice`. */
  price: string;
  capabilities: Capabilities;
  now?: Date;
  /** The station day (YYYY-MM-DD) the price starts on. Without it the price starts now. */
  startsOn?: string | null;
  /** `later` saves the price approved but not in use. Default: use it as soon as it is saved. */
  start?: PriceStart;
}): StagedChange[] {
  const base = { tenantId: input.tenantId, stationId: input.stationId };
  const draftId = nextId();
  const standIn = `${STAND_IN_PREFIX}${draftId}`;
  const out: StagedChange[] = [
    {
      id: `staged-${draftId}`,
      url: '/api/setup/commands',
      body: {
        commandType: 'DraftPriceChange',
        ...base,
        productId: input.productId,
        unitPrice: input.price,
        currency: 'USD',
        effectiveFrom: (input.now ?? new Date()).toISOString(),
        ...(input.startsOn ? { startsOn: input.startsOn } : {}),
      },
      standIn,
    },
  ];
  const commands = planPriceCommands(input.capabilities, input.start);
  if (commands.length > 0) {
    out.push({
      id: `staged-${nextId()}`,
      url: '/api/forecourt/commands',
      body: {
        commandType: 'AdvancePrice',
        ...base,
        priceId: standIn,
        steps: commands,
        expectedVersion: 0,
      },
    });
  }
  return out;
}

/** The body that takes a price that is already waiting one step further, or null if it cannot. */
export function advanceBody(input: {
  tenantId: string;
  stationId: string;
  price: Pick<SetupPrice, 'id' | 'state' | 'version'>;
  capabilities: Capabilities;
}): { body: Record<string, unknown>; label: string } | null {
  const { commands, label } = planPriceAdvance(input.price.state, input.capabilities);
  if (commands.length === 0 || !label) return null;
  return {
    label,
    body: {
      commandType: 'AdvancePrice',
      tenantId: input.tenantId,
      stationId: input.stationId,
      priceId: input.price.id,
      steps: commands,
      expectedVersion: input.price.version,
    },
  };
}

const isRealDay = (day: string): boolean => {
  const at = new Date(`${day}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    !Number.isNaN(at.getTime()) &&
    at.toISOString().slice(0, 10) === day
  );
};

export const START_DAY_TOO_EARLY =
  'A price cannot start before 01 Jan 2026. Pick 01 Jan 2026 or a later day.';
export const START_DAY_IN_FUTURE =
  'A price cannot start on a day that has not happened yet. Pick today or an earlier day.';

/** What is wrong with the chosen start day, or null. An empty day means "from approval". */
export function startDayProblem(day: string, today: string | null): string | null {
  if (!day) return null;
  if (!isRealDay(day)) {
    return 'Pick a real date.';
  }
  if (day < RECORDING_FLOOR_DATE) return START_DAY_TOO_EARLY;
  if (today && day > today) return START_DAY_IN_FUTURE;
  return null;
}

/** True when a chosen start day is before today, so the price is backdated. */
export const isBackdated = (day: string | null | undefined, today: string | null): boolean =>
  Boolean(day && today && day < today);

/** The same price already starting on the same station day (waiting or in use), as a sentence. */
export function samePriceSameDay(
  data: ConfigurationSetupOverview,
  productId: string,
  value: string,
  day: string,
): string | null {
  if (!day || !data.stationTimezone) return null;
  const clash = (data.prices ?? []).find(
    (p) =>
      p.productId === productId &&
      p.state !== 'CANCELLED' &&
      Number(p.unitPrice) === Number(value) &&
      deriveBusinessDate(p.effectiveFrom, data.stationTimezone as string) === day,
  );
  return clash
    ? `This fuel already has the same price starting on ${formatBusinessDate(day)}. Pick a different price or a different date.`
    : null;
}

export const PRICE_JUMP_FACTOR = 10;

/** True when the new price is more than 10 times the one in use: probably a slipped decimal point. */
export function isPriceJump(value: string, current: string | null): boolean {
  if (!current) return false;
  const now = Number(current);
  return now > 0 && Number(value) > now * PRICE_JUMP_FACTOR;
}

/** True when the new price is less than a tenth of the one in use: probably a slipped decimal point. */
export function isPriceDrop(value: string, current: string | null): boolean {
  if (!current) return false;
  const now = Number(current);
  return now > 0 && Number(value) < now / PRICE_JUMP_FACTOR;
}
