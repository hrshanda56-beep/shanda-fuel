'use client';

import { useMemo, useState } from 'react';
import { Card, EmptyState, StatusBadge } from '@/design-system/primitives';
import { FilterPills } from '@/design-system/tabs';
import { formatAmount, friendlyDate } from '../../sales-documents/format';
import type { ReleaseNoteListRow } from '../queries';
import styles from './release-notes.module.css';
import { noteStatusView } from './status';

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
    return rows.filter(
      (row) =>
        (filter === 'ALL' ||
          (filter === 'NEEDS_SORD' ? row.missingSOrdCount > 0 : row.status === filter)) &&
        (!needle ||
          [row.docNumber, row.releaseOrderRef, row.depotName, row.truckReg, row.driverName]
            .filter(Boolean)
            .some((value) => value!.toLowerCase().includes(needle))),
    );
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
      <div className={styles.head}>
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
        <input
          type="search"
          aria-label="Search release notes"
          placeholder="Search number, truck, driver, depot"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {waiting > 0 ? (
        <p className={styles.muted} role="status">
          {waiting === 1
            ? '1 draft is waiting for its S-ORD number.'
            : `${waiting} drafts are waiting for their S-ORD numbers.`}{' '}
          Open a draft and choose Edit to add it. A note cannot be issued without one.
        </p>
      ) : null}
      <Card>
        {shown.length === 0 ? (
          <p className={styles.muted} style={{ padding: 'var(--space-4)' }}>
            Nothing matches that.
          </p>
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
                <span>
                  <span className={styles.rowTitle}>
                    {row.docNumber ?? 'Draft'} · {row.depotName}
                  </span>
                  <span className={styles.rowMeta} style={{ display: 'block' }}>
                    {row.truckReg} · {row.driverName} · {friendlyDate(row.issueDate)}
                  </span>
                </span>
                <span style={{ textAlign: 'end' }}>
                  <span className={styles.rowAmount} style={{ display: 'block' }}>
                    {formatAmount(row.totalQuantity, 3, 0)} L
                  </span>
                  <StatusBadge tone={view.tone}>{view.text}</StatusBadge>
                  {row.missingSOrdCount > 0 ? (
                    <span className={styles.rowMeta} style={{ display: 'block' }}>
                      S-ORD number missing
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })
        )}
      </Card>
    </div>
  );
}
