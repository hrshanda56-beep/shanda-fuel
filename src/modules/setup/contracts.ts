export type FuelUnit = 'LITRES' | 'KILOGRAMS';
export type SetupProduct = Readonly<{
  id: string;
  code: string;
  name: string;
  status: string;
  /** Null for fuel types added before kinds existed. */
  kind?: string | null;
  blendPercent?: number | null;
  displayOrder?: number | null;
  unit: FuelUnit;
}>;
export type SetupTank = Readonly<{
  id: string;
  code: string;
  productId: string;
  capacityLitres: string;
  reorderLevelLitres: string | null;
  acceptableVarianceLitres: string | null;
  varianceRedLitres: string | null;
  status: string;
  /** True while nothing has been recorded against the tank, so it may be deleted or move fuel. */
  unused: boolean;
}>;
export type SetupPump = Readonly<{
  id: string;
  number: string;
  name: string | null;
  status: string;
  /** True while none of its nozzles has been used, so it may be deleted with them. */
  unused: boolean;
}>;
export type SetupNozzle = Readonly<{
  id: string;
  pumpId: string;
  number: string;
  productId: string;
  status: string;
  meterSerialNumber: string | null;
  /** The station date the meter started working, or null when there is no meter. */
  meterWorkingSince: string | null;
  /** True while the date can still be corrected (one meter, nothing recorded against it). */
  meterWorkingSinceEditable: boolean;
  /** True while no reading, sale or meter change has been recorded, so it may be deleted. */
  unused: boolean;
}>;
export type SetupShiftTemplate = Readonly<{
  id: string;
  code: string;
  name: string;
  startTime: string | null;
  durationMinutes: number;
  active: boolean;
  version: number;
}>;
export type SetupPrice = Readonly<{
  id: string;
  productId: string;
  unitPrice: string;
  currency: string;
  state: string;
  effectiveFrom: string;
  version: number;
}>;
export type SetupSupplier = Readonly<{
  id: string;
  code: string;
  legalName: string;
  registrationReference: string | null;
  status: string;
  version: number;
}>;

export type SetupSupervisor = Readonly<{ membershipId: string; name: string }>;

export type SetupBlocker = Readonly<{ code: string; message: string }>;

export type ReadinessAreaCode = 'PRICES' | 'TANKS' | 'PUMPS' | 'SHIFTS' | 'PAYMENTS' | 'STAFF';
export type ReadinessStatus = 'READY' | 'PARTIAL' | 'NOT_ENTERED';
export type StationSetupFacts = Readonly<{
  stationId: string;
  stationCode: string;
  stationName: string;
  legalEntityId: string;
  legalEntityName?: string;
  /** ONBOARDING until the station is activated; absent means live. */
  stationStatus?: 'ACTIVE' | 'ONBOARDING';
  activeProducts: number;
  pricedProducts: number;
  activeTanks: number;
  tanksMissingTolerance: number;
  /** Active tanks with no opening quantity recorded yet. */
  tanksMissingOpeningStock: number;
  /** Active tanks with an opening quantity but no opening cost, so the stock is unvalued. */
  tanksMissingOpeningCost: number;
  activePumps: number;
  activeNozzles: number;
  pumpsWithoutNozzle: number;
  activeShiftTemplates: number;
  providerAccounts: number;
  bankAccounts: number;
  assignedStaff: number;
  /** People invited to this station who have not accepted yet (absent in old payloads). */
  pendingInvitations?: number;
}>;
export type ReadinessArea = Readonly<{
  code: ReadinessAreaCode;
  label: string;
  status: ReadinessStatus;
  detail: string;
  blocks: string;
}>;
/** One thing that must be done before a station can go live, and the Settings tab that fixes it. */
export type ActivationMissing = Readonly<{
  code: ReadinessAreaCode;
  label: string;
  detail: string;
  tab: 'setup' | 'payments' | 'staff';
}>;
export type StationReadiness = Readonly<{
  stationId: string;
  stationCode: string;
  stationName: string;
  legalEntityId: string;
  stationStatus: 'ACTIVE' | 'ONBOARDING';
  /** What still stops this station going live. Opening stock is entered after go-live. */
  missing: readonly ActivationMissing[];
  /** True when the station is still being set up and nothing is missing. */
  canActivate: boolean;
  areas: readonly ReadinessArea[];
  ready: boolean;
  blockedSummary: string | null;
  /**
   * Things a station can go live without but should still have (payment accounts, opening
   * stock). The "complete this station" loop (#251) asks about them too. Absent in old payloads.
   */
  wants?: StationWants;
}>;
export type StationWants = Readonly<{
  /** No payment provider account serves this station. */
  providerAccount: boolean;
  /** The station's company has no bank account. */
  bankAccount: boolean;
  /** At least one active tank has no opening quantity recorded. */
  openingStock: boolean;
  /** Someone was invited to this station and has not accepted yet, so it need not be asked again. */
  invitationPending?: boolean;
}>;
export type PaymentProviderRow = Readonly<{
  id: string;
  code: string;
  name: string;
  providerType: 'CARD_ACQUIRER' | 'POS' | 'MOBILE_MONEY' | 'OTHER_ELECTRONIC';
  status: 'ACTIVE' | 'INACTIVE';
}>;
export type ProviderAccountRow = Readonly<{
  id: string;
  providerId: string;
  providerName: string;
  stationId: string | null;
  legalEntityId: string | null;
  accountReference: string;
  displayName: string;
  currency: string;
  status: 'ACTIVE' | 'INACTIVE';
  /** What the provider charges: a percentage of each settlement and/or a fixed fee. */
  feePercent?: string | null;
  feeFixed?: string | null;
}>;
export type BankAccountRow = Readonly<{
  id: string;
  legalEntityId: string;
  name: string;
  bankName: string;
  accountReferenceMasked: string;
  currency: string;
  status: 'ACTIVE' | 'INACTIVE';
}>;
export type SetupStationOption = Readonly<{
  id: string;
  code: string;
  name: string;
  legalEntityId: string;
  /** The company the station belongs to; bank accounts belong to it, not to the station. */
  legalEntityName?: string;
}>;

export type SetupCapabilities = Readonly<{
  products: boolean;
  tanks: boolean;
  forecourt: boolean;
  shiftTemplates: boolean;
  priceRequest: boolean;
  priceApprove: boolean;
  priceActivate: boolean;
  suppliers: boolean;
}>;

/** A `null` section means the caller may not read it; `[]` means "Not entered". */
export type ConfigurationSetupOverview = Readonly<{
  tenantId: string;
  stationId: string;
  stationStatus: string;
  capabilities: SetupCapabilities;
  products: readonly SetupProduct[] | null;
  tanks: readonly SetupTank[] | null;
  pumps: readonly SetupPump[] | null;
  nozzles: readonly SetupNozzle[] | null;
  shiftTemplates: readonly SetupShiftTemplate[] | null;
  prices: readonly SetupPrice[] | null;
  suppliers: readonly SetupSupplier[] | null;
  /** Active supervisors assigned to this station; the responsible one is chosen from them. */
  supervisors: readonly SetupSupervisor[] | null;
  responsibleSupervisorMembershipId: string | null;
  /** Today's date at the station (YYYY-MM-DD), from the station's own time zone. */
  stationToday?: string | null;
  /** The station's IANA time zone, used to say which station day a price starts on. */
  stationTimezone?: string | null;
  blockers: readonly SetupBlocker[];
}>;

export type SetupOverview =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'error' }>
  | Readonly<{
      status: 'ready';
      tenantId: string;
      canViewReadiness: boolean;
      canViewPayments: boolean;
      canManagePayments: boolean;
      stations: readonly StationReadiness[];
      stationOptions: readonly SetupStationOption[];
      providers: readonly PaymentProviderRow[];
      providerAccounts: readonly ProviderAccountRow[];
      bankAccounts: readonly BankAccountRow[];
    }>;
