import type { Metadata } from 'next';

import { EntryShell } from '@/design-system/entry/entry-shell';
import { SalesForm } from '@/modules/sales/ui/sales-form';

export const metadata: Metadata = {
  title: 'Talk to us',
  robots: { index: false, follow: false },
};

export default function ContactSalesPage() {
  return (
    <EntryShell>
      <SalesForm />
    </EntryShell>
  );
}
