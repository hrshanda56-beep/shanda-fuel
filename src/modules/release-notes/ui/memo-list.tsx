'use client';

import { useState } from 'react';
import { Icon } from '@/design-system/icons';
import { StatusBadge } from '@/design-system/primitives';
import { FilterPills } from '@/design-system/tabs';
import { friendlyDate } from '../../sales-documents/format';
import type { NoicMemo } from '../memo-queries';
import { litresText, memoReplyState, requestedM3, type MemoReplyState } from '../sord';
import type { NoicSordScreen } from '../sord-queries';
import styles from './release-notes.module.css';

const VIEW = {
  WAITING: { text: 'Waiting for NOIC', tone: 'warning' },
  PART: { text: 'Part replied', tone: 'informational' },
  REPLIED: { text: 'Replied', tone: 'positive' },
  CANCELLED: { text: 'Cancelled', tone: 'neutral' },
} as const;

export function MemoStateBadge({ state }: { state: MemoReplyState }) {
  return <StatusBadge tone={VIEW[state].tone}>{VIEW[state].text}</StatusBadge>;
}

type Filter = 'ALL' | 'WAITING' | 'REPLIED' | 'CANCELLED';

const unique = (values: string[]) => [...new Set(values)];

/** Every memo, newest first with cancelled ones last, each saying whether NOIC has answered. */
export function MemoList({
  memos,
  sords,
  onOpen,
}: {
  memos: NoicMemo[];
  sords: NoicSordScreen;
  onOpen: (id: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const shown = memos
    .map((memo) => ({ memo, state: memoReplyState(memo, sords) }))
    .filter(
      ({ memo, state }) =>
        // A part-answered memo is still waiting for the rest.
        (filter === 'ALL' || filter === (state === 'PART' ? 'WAITING' : state)) &&
        (!needle ||
          [
            memo.docNumber,
            ...memo.lines.flatMap((line) => [line.supplierName, line.releaseRef, line.location]),
          ].some((value) => value.toLowerCase().includes(needle))),
    )
    .sort((a, b) => Number(a.state === 'CANCELLED') - Number(b.state === 'CANCELLED'));

  return (
    <>
      <div className={styles.toolbar}>
        <label className={styles.search}>
          <Icon name="search" size="sm" />
          <input
            type="search"
            aria-label="Search NOIC memos"
            placeholder="Search number, supplier, ref"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <FilterPills
          label="Show NOIC memos"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'ALL', label: 'All' },
            { value: 'WAITING', label: 'Waiting' },
            { value: 'REPLIED', label: 'Replied' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ]}
        />
      </div>
      <section className={styles.list} aria-label="NOIC memos">
        {shown.length === 0 ? (
          <p className={styles.listEmpty}>Nothing matches that.</p>
        ) : (
          shown.map(({ memo, state }) => {
            const refs = memo.lines.map((line) => line.releaseRef);
            return (
              <button
                key={memo.id}
                type="button"
                className={state === 'CANCELLED' ? `${styles.row} ${styles.rowMuted}` : styles.row}
                onClick={() => onOpen(memo.id)}
              >
                <span className={styles.rowMain}>
                  <span className={styles.rowEyebrow}>{memo.docNumber}</span>
                  <span className={styles.rowTitle}>
                    {unique(memo.lines.map((line) => line.supplierName)).join(', ')}
                  </span>
                  <span className={styles.rowMeta}>
                    <span>{friendlyDate(memo.memoDate)}</span>
                    <span>{unique(memo.lines.map((line) => line.location)).join(', ')}</span>
                    <span>{refs.length === 1 ? refs[0] : `${refs.length} release refs`}</span>
                  </span>
                </span>
                <span className={styles.rowSide}>
                  <span className={styles.rowAmount}>
                    {litresText(requestedM3(memo.lines))}
                    <span className={styles.rowUnit}> M3</span>
                  </span>
                  <MemoStateBadge state={state} />
                </span>
                <span className={styles.rowGo} aria-hidden="true">
                  <Icon name="chevron-right" size="sm" />
                </span>
              </button>
            );
          })
        )}
      </section>
    </>
  );
}
