'use client';

import { useMemo, useState } from 'react';
import { Icon } from '@/design-system/icons';
import { EmptyState, StatusBadge } from '@/design-system/primitives';
import { FilterPills } from '@/design-system/tabs';
import { formatAmount, friendlyDate } from '../../sales-documents/format';
import type { ReleaseNoteListRow } from '../queries';
import styles from './release-notes.module.css';
import { noteStatusView } from './status';

/**
 * Drafts first (the list arrives newest first, and the sort keeps that order), then issued notes
 * with the highest RN number first, then everything else in the order it arrived.
 */
function byDraftsThenNumber(a: ReleaseNoteListRow, b: ReleaseNoteListRow): number {
  const rank = (row: ReleaseNoteListRow) =>
    row.status === 'DRAFT' ? 0 : row.status === 'ISSUED' ? 1 : 2;
  const apart = rank(a) - rank(b);
  if (apart !== 0) return apart;
  if (a.status === 'ISSUED' && b.status === 'ISSUED') {
    return (b.docNumber ?? '').localeCompare(a.docNumber ?? '', undefined, { numeric: true });
  }
  return 0;
}

type Filter = 'ALL' | 'DRAFT' | 'NEEDS_SORD' | 'ISSUED' | 'VOIDED';

export function NoteList({
  rows,
  onOpen,
}: {
  rows: ReleaseNoteListRow[];
  onOpen: (id: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows
      .filter(
        (row) =>
          (filter === 'ALL' ||
            (filter === 'NEEDS_SORD' ? row.missingSOrdCount > 0 : row.status === filter)) &&
          (!needle ||
            [row.docNumber, row.releaseOrderRef, row.depotName, row.truckReg, row.driverName]
              .filter(Boolean)
              .some((value) => value!.toLowerCase().includes(needle))),
      )
      .sort(byDraftsThenNumber);
  }, [rows, filter, search]);
  const waiting = rows.filter((row) => row.missingSOrdCount > 0).length;

  if (rows.length === 0) {
    return (
      <EmptyState
        title="No release notes yet"
        message="A release note tells a depot to release fuel onto a named truck. Make your first one with the button above."
      />
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.toolbar}>
        <label className={styles.search}>
          <Icon name="search" size="sm" />
          <input
            type="search"
            aria-label="Search release notes"
            placeholder="Search number, truck, driver, depot"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <FilterPills
          label="Show release notes"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'ALL', label: 'All' },
            { value: 'DRAFT', label: 'Drafts' },
            ...(waiting > 0
              ? [{ value: 'NEEDS_SORD' as const, label: `Needs S-ORD (${waiting})` }]
              : []),
            { value: 'ISSUED', label: 'Issued' },
            { value: 'VOIDED', label: 'Cancelled' },
          ]}
        />
      </div>
      {waiting > 0 ? (
        <p className={styles.waiting} role="status">
          {waiting === 1
            ? '1 draft is waiting for its S-ORD number.'
            : `${waiting} drafts are waiting for their S-ORD numbers.`}{' '}
          Open a draft and choose Add S-ORD numbers. A note cannot be issued without one.
        </p>
      ) : null}
      <section className={styles.list} aria-label="Release notes">
        {shown.length === 0 ? (
          <p className={styles.listEmpty}>Nothing matches that.</p>
        ) : (
          shown.map((row) => {
            const view = noteStatusView(row.status);
            return (
              <button
                key={row.id}
                type="button"
                className={styles.row}
                onClick={() => onOpen(row.id)}
              >
                <span className={styles.rowMain}>
                  <span className={styles.rowEyebrow}>{row.docNumber ?? 'Draft'}</span>
                  <span className={styles.rowTitle}>{row.depotName}</span>
                  <span className={styles.rowMeta}>
                    <span className={styles.plate}>{row.truckReg}</span>
                    <span>{row.driverName}</span>
                    <span>{friendlyDate(row.issueDate)}</span>
                    {row.missingSOrdCount > 0 ? (
                      <span className={styles.rowWarn}>S-ORD missing</span>
                    ) : null}
                  </span>
                </span>
                <span className={styles.rowSide}>
                  <span className={styles.rowAmount}>
                    {formatAmount(row.totalQuantity, 3, 0)}
                    <span className={styles.rowUnit}> L</span>
                  </span>
                  <StatusBadge tone={view.tone}>{view.text}</StatusBadge>
                </span>
                <span className={styles.rowGo} aria-hidden="true">
                  <Icon name="chevron-right" size="sm" />
                </span>
              </button>
            );
          })
        )}
      </section>
    </div>
  );
}
