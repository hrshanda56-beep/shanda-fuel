import { PLANS, SELF_SERVICE_PLAN_KEYS, type PlanKey } from './tiers';

/**
 * What a plan tells the customer (DEC-064/065). Every plan includes the whole product; plans differ
 * only in how many stations and staff they allow. Do not list a feature here that is not built, and
 * do not add a plan-only feature without a recorded decision and server enforcement.
 */
export const PLAN_AUDIENCE: Record<PlanKey, string> = {
  STARTER: 'For a single station getting started.',
  GROWTH: 'For a small business running a few stations.',
  GROUP: 'For a group managing many stations from one place.',
  UNLIMITED: 'Arranged with us for your business.',
};

export type FeatureGroup = { title: string; items: string[] };

export const INCLUDED_IN_EVERY_PLAN: FeatureGroup[] = [
  {
    title: 'Daily operations',
    items: [
      'Shift and daily sales capture for attendants and supervisors',
      'Reconciliations of fuel sold against cash and payments',
      'Tank stock, dips and fuel deliveries',
    ],
  },
  {
    title: 'Money',
    items: [
      'Cash and banking records',
      'Provider payouts, expenses and profit views',
      'Customers, account sales, quotes and invoices',
      'Staff fuel benefit',
    ],
  },
  {
    title: 'Suppliers and purchasing',
    items: ['Suppliers and transporters', 'Purchase orders and payments due'],
  },
  {
    title: 'Reports and compliance',
    items: ['Reports across your stations', 'ZERA returns'],
  },
  {
    title: 'Safety and control',
    items: [
      'Roles and permissions for every person you add',
      'A full activity log of who did what',
      'Your data kept separate from every other business',
    ],
  },
];

/** The numbers that differ by plan, one row each in the comparison table. */
export function limitRows(): { label: string; values: string[] }[] {
  const show = (value: number | null) => (value === null ? 'No limit' : String(value));
  return [
    {
      label: 'Stations',
      values: SELF_SERVICE_PLAN_KEYS.map((key) => show(PLANS[key].maxStations)),
    },
    {
      label: 'Staff and invitations',
      values: SELF_SERVICE_PLAN_KEYS.map((key) => show(PLANS[key].maxStaff)),
    },
  ];
}
