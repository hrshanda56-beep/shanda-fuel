'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button, EmptyState, SuccessState } from '@/design-system/primitives';
import { ShellBack } from '@/design-system/shell-back';
import { TabSwitcher } from '@/design-system/tabs';
import type {
  ReleaseNoteCapabilities,
  ReleaseNoteDetail,
  ReleaseNoteFuelOption,
  ReleaseNoteListRow,
  ReleaseNoteRegister,
} from '../queries';
import type { NoicMemoScreen } from '../memo-queries';
import type { NoicSordScreen } from '../sord-queries';
import type { CustomerLoadScreen } from '../load-queries';
import { LoadPanel } from './load-panel';
import { AuthorityPanel } from './authority-panel';
import { MemoPanel } from './memo-panel';
import { NoteDetail } from './note-detail';
import { NoteEditor } from './note-editor';
import { NoteList } from './note-list';
import { RegisterPanel } from './register-panel';
import { SordPanel } from './sord-panel';
import { useReleaseNoteCommand } from './use-release-note-command';
import styles from './release-notes.module.css';

export type ReleaseNotesInitial = {
  tenantId: string;
  legalEntityId: string;
  capabilities: ReleaseNoteCapabilities;
  /** Whether the company details (printed at the top) have been set up. */
  hasLetterhead: boolean;
  rows: ReleaseNoteListRow[];
  fuels: ReleaseNoteFuelOption[];
  customers: { customerId: string; name: string }[];
  register: ReleaseNoteRegister | null;
  mode: 'list' | 'new' | 'edit' | 'view';
  tab: 'notes' | 'memo' | 'sord' | 'loads' | 'register' | 'authority';
  /** Read only on the NOIC memo tab. */
  memos: NoicMemoScreen | null;
  /** Read on the memo and S-ORD tabs, and while a note is being made. */
  sords: NoicSordScreen | null;
  /** Read only on the customer deliveries tab. */
  loads: CustomerLoadScreen | null;
  detail: ReleaseNoteDetail | null;
  today: string;
};

const BASE = '/release-notes';

/**
 * Release notes: the paper a depot needs to release fuel onto a named truck. Standalone, like
 * quotations and invoices: nothing here changes stock, cash, accounts or any report. The address
 * (`?doc=`, `?new=`, `?edit=`, `?tab=`) says which screen is showing, so the back button and a
 * copied link both work.
 */
export function ReleaseNotesWorkspace({ initial }: { initial: ReleaseNotesInitial }) {
  const router = useRouter();
  const params = useSearchParams();
  const [notice, setNotice] = useState<string | null>(null);
  const justSaved = initial.mode === 'view' && params.get('saved') === '1';
  const shownNotice =
    notice ?? (justSaved ? 'Saved as a draft. Check it, then issue it when it is ready.' : null);
  const { capabilities, tenantId, legalEntityId } = initial;
  const go = (query: string) => router.push(query ? `${BASE}?${query}` : BASE);
  const reload = () => router.refresh();
  // A memo being made or read has the screen to itself, without the tabs.
  const openMemo = initial.tab === 'memo' ? params.get('memo') : null;
  const openSord = initial.tab === 'sord' ? params.get('sord') : null;
  const openLoad = initial.tab === 'loads' ? params.get('load') : null;
  const locations = [
    ...new Set(['Feruka', 'Msasa', ...(initial.register?.depots.map((depot) => depot.name) ?? [])]),
  ];

  // Msasa and Feruka are the usual depots, so they are there from the first note. Opening the
  // wizard adds any that are missing (safe to repeat), then refreshes so they show as choices.
  const seeder = useReleaseNoteCommand(tenantId);
  const seeded = useRef(false);
  const starterNames = ['Msasa', 'Feruka'];
  const missingStarters =
    initial.register !== null &&
    starterNames.some(
      (name) =>
        !initial.register?.depots.some((d) => d.name.trim().toLowerCase() === name.toLowerCase()),
    );
  const needsSeed =
    (initial.mode === 'new' || initial.mode === 'edit') &&
    initial.hasLetterhead &&
    capabilities.manageTrucks &&
    missingStarters;
  useEffect(() => {
    if (!needsSeed || seeded.current) return;
    seeded.current = true;
    void seeder.send({ commandType: 'SeedReleaseNoteDepots', tenantId, legalEntityId }, () =>
      router.refresh(),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsSeed]);

  if (initial.mode !== 'list' && !initial.hasLetterhead) {
    return (
      <div className={styles.page}>
        <EmptyState
          title="Set up your company details first"
          message="They are printed at the top of every release note, quotation and invoice."
          action={
            <Button onClick={() => router.push('/sales-documents?company=1')}>
              Add company details
            </Button>
          }
        />
      </div>
    );
  }

  const tabs = [
    { value: 'notes' as const, label: 'Release notes' },
    { value: 'memo' as const, label: 'NOIC memo' },
    { value: 'sord' as const, label: 'S-ORD numbers' },
    { value: 'loads' as const, label: 'Customer deliveries' },
    { value: 'register' as const, label: 'Depots, trucks & drivers' },
    ...(capabilities.manageAuthority
      ? [{ value: 'authority' as const, label: 'Stamp & signatures' }]
      : []),
  ];

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        {initial.mode === 'new' || initial.mode === 'edit' ? (
          <ShellBack label="All release notes" onClick={() => go('')} />
        ) : null}
        {openMemo ? <ShellBack label="All NOIC memos" onClick={() => go('tab=memo')} /> : null}
        {openSord ? <ShellBack label="All S-ORD numbers" onClick={() => go('tab=sord')} /> : null}
        {openLoad ? (
          <ShellBack label="All customer deliveries" onClick={() => go('tab=loads')} />
        ) : null}
        {initial.mode === 'list' && !openMemo && !openSord && !openLoad ? (
          <TabSwitcher
            label="Release note views"
            tabs={tabs}
            value={initial.tab}
            onChange={(value) => go(value === 'notes' ? '' : `tab=${value}`)}
          />
        ) : null}
        {initial.mode === 'list' && initial.tab === 'notes' && capabilities.create ? (
          <Button
            onClick={() =>
              initial.hasLetterhead ? go('new=1') : router.push('/sales-documents?company=1')
            }
          >
            New release note
          </Button>
        ) : null}
      </div>
      {shownNotice ? <SuccessState title="Done" message={shownNotice} /> : null}

      {initial.mode === 'list' && initial.tab === 'notes' ? (
        initial.hasLetterhead ? (
          <NoteList rows={initial.rows} onOpen={(id) => go(`doc=${id}`)} />
        ) : (
          <EmptyState
            title="Set up your company details"
            message="Add your company name and address once. They are printed at the top of every release note."
            action={
              <Button onClick={() => router.push('/sales-documents?company=1')}>
                Add company details
              </Button>
            }
          />
        )
      ) : null}

      {initial.mode === 'list' && initial.tab === 'memo' && initial.memos && initial.sords ? (
        initial.hasLetterhead ? (
          <MemoPanel
            key={params.get('memo') ?? 'list'}
            tenantId={tenantId}
            legalEntityId={legalEntityId}
            screen={initial.memos}
            sords={initial.sords}
            fuels={initial.fuels}
            locations={locations}
            today={initial.today}
            open={params.get('memo')}
            canCreate={capabilities.create}
            canCancel={capabilities.void}
            onOpen={(memo) => {
              setNotice(null);
              go(memo ? `tab=memo&memo=${memo}` : 'tab=memo');
            }}
            onOpenSord={(id) => {
              setNotice(null);
              go(`tab=sord&sord=${id}`);
            }}
            onRecordReply={(lineId) => {
              setNotice(null);
              go(`tab=sord&sord=new&line=${lineId}`);
            }}
            onChanged={(message) => {
              setNotice(message);
              reload();
            }}
          />
        ) : (
          <EmptyState
            title="Set up your company details"
            message="Add your company name, logo and contacts once. They are printed at the top of every memo."
            action={
              <Button onClick={() => router.push('/sales-documents?company=1')}>
                Add company details
              </Button>
            }
          />
        )
      ) : null}

      {initial.mode === 'list' && initial.tab === 'sord' && initial.sords ? (
        <SordPanel
          key={params.get('sord') ?? 'list'}
          tenantId={tenantId}
          legalEntityId={legalEntityId}
          screen={initial.sords}
          fuels={initial.fuels}
          locations={locations}
          today={initial.today}
          open={params.get('sord')}
          lineId={params.get('line')}
          canCreate={capabilities.create}
          canCancel={capabilities.void}
          onOpen={(sord) => {
            setNotice(null);
            go(sord ? `tab=sord&sord=${sord}` : 'tab=sord');
          }}
          onOpenNote={(id) => go(`doc=${id}`)}
          onChanged={(message) => {
            setNotice(message);
            reload();
          }}
        />
      ) : null}

      {initial.mode === 'list' && initial.tab === 'loads' && initial.loads && initial.register ? (
        <LoadPanel
          key={openLoad ?? 'list'}
          tenantId={tenantId}
          legalEntityId={legalEntityId}
          screen={initial.loads}
          register={initial.register}
          fuels={initial.fuels}
          customers={initial.customers}
          locations={locations}
          today={initial.today}
          open={openLoad}
          canCreate={capabilities.create}
          canCancel={capabilities.void}
          onOpen={(load) => {
            setNotice(null);
            go(load ? `tab=loads&load=${load}` : 'tab=loads');
          }}
          onChanged={(message) => {
            setNotice(message);
            reload();
          }}
        />
      ) : null}

      {initial.mode === 'list' && initial.tab === 'register' && initial.register ? (
        <RegisterPanel
          tenantId={tenantId}
          legalEntityId={legalEntityId}
          register={initial.register}
          canManage={capabilities.manageTrucks}
          onChanged={(message) => {
            setNotice(message);
            reload();
          }}
        />
      ) : null}

      {initial.mode === 'list' &&
      initial.tab === 'authority' &&
      initial.register &&
      capabilities.manageAuthority ? (
        <AuthorityPanel
          tenantId={tenantId}
          legalEntityId={legalEntityId}
          register={initial.register}
          onChanged={(message) => {
            setNotice(message);
            reload();
          }}
        />
      ) : null}

      {(initial.mode === 'new' || initial.mode === 'edit') && initial.register ? (
        <NoteEditor
          key={`${initial.detail?.id ?? 'new'}-${initial.register.depots.length}`}
          tenantId={tenantId}
          legalEntityId={legalEntityId}
          existing={initial.mode === 'edit' ? initial.detail : null}
          register={initial.register}
          fuels={initial.fuels}
          customers={initial.customers}
          sords={initial.sords?.sords ?? []}
          capabilities={capabilities}
          today={initial.today}
          onSaved={(id) => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            go(`doc=${id}&saved=1`);
          }}
          onCancel={() => (initial.detail ? go(`doc=${initial.detail.id}`) : go(''))}
        />
      ) : null}

      {initial.mode === 'view' && initial.detail ? (
        <NoteDetail
          key={`${initial.detail.id}-${initial.detail.version}`}
          tenantId={tenantId}
          legalEntityId={legalEntityId}
          note={initial.detail}
          capabilities={capabilities}
          onEdit={() => go(`edit=${initial.detail!.id}`)}
          onBack={() => go('')}
          onRemoved={(message) => {
            setNotice(message);
            go('');
          }}
          onChanged={(message) => {
            setNotice(message);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}
