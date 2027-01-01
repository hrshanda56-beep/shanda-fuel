'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, EmptyState, SuccessState } from '@/design-system/primitives';
import { ShellBack } from '@/design-system/shell-back';
import type {
  SalesDocumentCapabilities,
  SalesDocumentDetail,
  SalesDocumentFuelOption,
  SalesDocumentListRow,
  SalesDocumentProfileView,
  SalesDocumentRecipient,
} from '../queries';
import { CompanyForm } from './company-form';
import { DocumentDetail } from './document-detail';
import { DocumentEditor } from './document-editor';
import { DocumentList } from './document-list';
import styles from './sales-documents.module.css';

export type SalesDocumentsInitial = {
  tenantId: string;
  legalEntityId: string;
  defaultCompanyName: string;
  capabilities: SalesDocumentCapabilities;
  profile: SalesDocumentProfileView | null;
  customers: { customerId: string; name: string }[];
  fuels: SalesDocumentFuelOption[];
  /** Who earlier documents were made out to, for typing suggestions. */
  recipients: SalesDocumentRecipient[];
  rows: SalesDocumentListRow[];
  /** Which screen the address asks for. */
  mode: 'list' | 'new' | 'edit' | 'view';
  newType: 'QUOTATION' | 'INVOICE';
  detail: SalesDocumentDetail | null;
  /** The station being worked in, if one is chosen; fuel prices come from it. */
  stationId: string | null;
  /** The business date (YYYY-MM-DD) as the server sees it; used to tell what is overdue. */
  today: string;
};

const BASE = '/sales-documents';

/**
 * Quotations, invoices and receipts. Standalone: nothing here changes customer accounts, cash,
 * profit or any report. The address (`?doc=`, `?new=`, `?edit=`) says which screen is showing, so
 * the browser's back button and a copied link both work.
 */
export function SalesDocumentsWorkspace({ initial }: { initial: SalesDocumentsInitial }) {
  const router = useRouter();
  const params = useSearchParams();
  const [notice, setNotice] = useState<string | null>(null);
  // Set by the editor after a save. It rides in the address because the screen is rebuilt when it
  // moves to the saved document, which would lose a message kept only in memory.
  const justSaved = initial.mode === 'view' && params.get('saved') === '1';
  const shownNotice =
    notice ??
    (justSaved && initial.detail
      ? `Saved. Your ${initial.detail.docType.toLowerCase()} is saved as a draft. Check it, then issue it when it is ready.`
      : null);
  const [companyOpen, setCompanyOpen] = useState(false);
  const wantsCompany = params.get('company') === '1';
  // Opened after the page has loaded, so the server and browser render the same thing first.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deliberate: open after hydration
    if (wantsCompany) setCompanyOpen(true);
  }, [wantsCompany]);
  const { capabilities, profile, tenantId, legalEntityId } = initial;

  const go = (query: string) => router.push(query ? `${BASE}?${query}` : BASE);
  const reload = () => router.refresh();

  if (initial.mode !== 'list' && !profile) {
    // Cannot happen through the buttons (they ask for company details first); a pasted link lands here.
    return (
      <div className={styles.page}>
        <EmptyState
          title="Set up your company details first"
          message="They are printed at the top of every document."
          action={<Button onClick={() => go('')}>Back</Button>}
        />
      </div>
    );
  }

  const head = (
    <div className={styles.head}>
      {initial.mode !== 'list' ? <ShellBack label="All documents" onClick={() => go('')} /> : null}
      {initial.mode === 'list' ? (
        <div className={styles.actions}>
          {capabilities.create ? (
            <>
              <Button onClick={() => (profile ? go('new=QUOTATION') : setCompanyOpen(true))}>
                New quotation
              </Button>
              <Button
                variant="secondary"
                onClick={() => (profile ? go('new=INVOICE') : setCompanyOpen(true))}
              >
                New invoice
              </Button>
            </>
          ) : null}
          {capabilities.manageProfile ? (
            <Button variant="quiet" onClick={() => setCompanyOpen(true)}>
              Company details
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <div className={styles.page}>
      {head}
      {shownNotice ? <SuccessState title="Done" message={shownNotice} /> : null}
      {initial.mode === 'list' && profile?.fromOrganisation && capabilities.manageProfile ? (
        <p className={styles.muted}>
          Documents use your organisation&apos;s name. Add your address, phone and logo under
          Company details.
        </p>
      ) : null}

      {initial.mode === 'list' ? (
        profile ? (
          <DocumentList
            rows={initial.rows}
            today={initial.today}
            tenantId={tenantId}
            legalEntityId={legalEntityId}
            canConvert={capabilities.create}
            onOpen={(id) => go(`doc=${id}`)}
          />
        ) : (
          <EmptyState
            title="Set up your company details"
            message={
              capabilities.manageProfile
                ? 'Add your company name and address once. They are printed at the top of every quotation, invoice and receipt.'
                : 'Ask the owner to add the company details. They are printed at the top of every document.'
            }
            action={
              capabilities.manageProfile ? (
                <Button onClick={() => setCompanyOpen(true)}>Add company details</Button>
              ) : undefined
            }
          />
        )
      ) : null}

      {(initial.mode === 'new' || initial.mode === 'edit') && profile ? (
        <DocumentEditor
          key={initial.detail?.id ?? initial.newType}
          tenantId={tenantId}
          legalEntityId={legalEntityId}
          docType={
            initial.mode === 'edit' && initial.detail?.docType !== 'RECEIPT'
              ? (initial.detail?.docType as 'QUOTATION' | 'INVOICE')
              : initial.newType
          }
          existing={initial.mode === 'edit' ? initial.detail : null}
          profile={profile}
          customers={initial.customers}
          fuels={initial.fuels}
          recipients={initial.recipients}
          stationId={initial.stationId}
          onSaved={(id) => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            go(`doc=${id}&saved=1`);
          }}
          onCancel={() => (initial.detail ? go(`doc=${initial.detail.id}`) : go(''))}
        />
      ) : null}

      {initial.mode === 'view' && initial.detail ? (
        <DocumentDetail
          key={`${initial.detail.id}-${initial.detail.version}`}
          tenantId={tenantId}
          legalEntityId={legalEntityId}
          doc={initial.detail}
          today={initial.today}
          capabilities={capabilities}
          onOpen={(id) => go(`doc=${id}`)}
          onEdit={() => go(`edit=${initial.detail!.id}`)}
          onChanged={(message, id) => {
            setNotice(message);
            if (id && id !== initial.detail!.id) go(`doc=${id}`);
            else reload();
          }}
        />
      ) : null}

      <CompanyForm
        key={profile?.version ?? 'new'}
        open={companyOpen}
        tenantId={tenantId}
        legalEntityId={legalEntityId}
        profile={profile}
        defaultName={initial.defaultCompanyName}
        onClose={() => setCompanyOpen(false)}
        onSaved={() => {
          setCompanyOpen(false);
          setNotice('Company details saved.');
          reload();
        }}
      />
    </div>
  );
}
