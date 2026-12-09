export type RecordData = {
  state: string;
  version: number;
  approvalBlocked?: boolean;
  /** Who submitted the day and when; null until it has been submitted, or when the name is not known. */
  submitter?: { name: string; submittedAt: string | null } | null;
  /** What this person may do on a submitted reconciliation; absent means not known. */
  canApprove?: boolean;
  canReturn?: boolean;
  /** Whether this person is an administrator who may correct a recorded opening reading. */
  canCorrectOpening?: boolean;
  /**
   * The newest saved copy of this report, with what this person may do to it next. After an
   * approval it still has to be posted and then locked; each step is its own command with its own
   * permission, so the screen needs the copy's id and version and whether each step is allowed.
   */
  revision?: { id: string; state: string; version: number } | null;
  canPost?: boolean;
  canLockReport?: boolean;
  requiresApproverNote?: boolean;
  /** Fuels sold in this report whose stock has no known cost, so profit for the day is incomplete. */
  unvaluedFuels?: string[];
  /** The tank and fuel behind each missing cost, so the cost can be entered from the screen. */
  unvaluedStreams?: Array<{ name: string; tankId: string; productId: string }>;
  approvalNote: string | null;
  /** Why a manager sent the day back; only set while the record is returned. */
  returnReason?: string | null;
  business_date: string;
  /** Customer accounts that may be charged at this station, with what they may still spend. */
  customerAccounts: Array<{
    id: string;
    name: string;
    accountType: 'CREDIT' | 'PREPAID_VALUE';
    available: string;
  }>;
  attendants: Array<{ attendantId: string }>;
  readings: Array<{
    id: string;
    nozzleId: string;
    productId: string;
    shiftId: string;
    openingReading: string;
    closingReading: string;
    sellingPriceId: string;
    unitPrice: string;
    litresSold: string;
    salesValue: string;
  }>;
  payments: Array<{
    id: string;
    method: string;
    amount: string;
    reference: string | null;
    note: string | null;
    customerAccountId: string | null;
    beneficiaryName: string | null;
  }>;
  expenses: Array<{
    id: string;
    category: string;
    description: string;
    amount: string;
    paymentMethod: string;
    personPaid: string | null;
    reference: string | null;
  }>;
  deliveries: Array<{
    deliveryId: string;
    deliveryNoteNumber: string;
    productId?: string;
    actualQuantityLitres: string;
  }>;
  dips: Array<{
    dipId: string;
    tankId: string;
    tankCode?: string;
    measuredAt?: string;
    physicalLitres: string;
  }>;
  /** Every active tank at the station, so each one is listed even before it has a dip or a tolerance. */
  tanks: Array<{
    tankId: string;
    code: string;
    productId: string;
    productName: string;
    /** How this fuel is measured, so figures read "kg" for gas and "L" for petrol. */
    unit?: 'LITRES' | 'KILOGRAMS';
    capacityLitres: string;
    toleranceLitres: string | null;
    /** The red limit; empty means twice the yellow one. */
    redLitres?: string | null;
    /** Dipstick readings in millimetres can be turned into litres. */
    hasMillimetreChart: boolean;
    /** Litres the books say are in the tank at the end of the day; null when it cannot be told. */
    expectedLitres?: string | null;
  }>;
  cash: {
    countedCash: string;
    expectedPhysicalCash: string;
    cashPaidExpenses: string;
    netExpectedCash: string;
    cashVariance: string;
  } | null;
  explanations: Array<{ category: string; explanation: string }>;
  totals: {
    expectedSales: string;
    accountedSales: string;
    salesVariance: string;
    cashVariance: string | null;
    stockVariance: Record<string, string>;
  };
};
