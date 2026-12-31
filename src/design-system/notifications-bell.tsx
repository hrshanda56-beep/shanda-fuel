'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useOpenedRows } from '../app/_overview/use-opened-rows';
import { useT } from '@/platform/i18n/client';
import { Icon } from './icons';
import { Modal } from './modal';
import { bellKey, loadBell, readFreshBell, type BellRow } from './notifications-cache';

type Row = BellRow;

type Scope = Readonly<{ tenantId?: string; legalEntityId?: string; stationId?: string }>;

/** How often the bell looks again while the page stays open. */
const REFRESH_MS = 120_000;
const FIRST_PAGE = 1;

/**
 * The bell in the header, on every page. It lists what is waiting for this person and shows a dot
 * with a count of what they have not opened yet. "Opened" is remembered in this browser only.
 *
 * Page changes, focus and the timer reuse one shared answer while it is fresh (see
 * `notifications-cache`); opening the bell or changing its page always asks the server again.
 */
export function NotificationsBell({ scope }: { scope: Scope }) {
  const t = useT();
  const { tenantId, legalEntityId, stationId } = scope;
  const firstKey = tenantId
    ? bellKey({ tenantId, legalEntityId, stationId, page: FIRST_PAGE })
    : undefined;
  const [saved] = useState(() => (firstKey ? readFreshBell(firstKey) : undefined));
  const [rows, setRows] = useState<readonly Row[]>(saved?.items ?? []);
  const [more, setMore] = useState(saved?.more ?? 0);
  const [page, setPage] = useState(FIRST_PAGE);
  const [loadingPage, setLoadingPage] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>(saved ? 'ready' : 'loading');
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pageRef = useRef(FIRST_PAGE);
  /** Replaced when the scope changes and cleared on unmount, so a late answer is not shown. */
  const activeRef = useRef<object | null>(null);
  const { isUnread, markOpened, markAllOpened } = useOpenedRows();

  const refresh = useCallback(
    async ({ force = false, page: requestedPage = pageRef.current } = {}) => {
      if (!tenantId) return;
      const navigating = requestedPage !== pageRef.current;
      if (navigating) setLoadingPage(true);
      const params = new URLSearchParams({ tenantId });
      if (legalEntityId) params.set('legalEntityId', legalEntityId);
      if (stationId) params.set('stationId', stationId);
      params.set('page', String(requestedPage));
      const key = bellKey({ tenantId, legalEntityId, stationId, page: requestedPage });
      const token = activeRef.current;
      const stillShown = () => token !== null && activeRef.current === token;
      try {
        // Not cancelled when this bell unmounts: the next bell (the page after the loading
        // screen) joins the same request instead of starting its own.
        const body = await loadBell(
          key,
          async () => {
            const response = await fetch(`/api/notifications?${params}`, { cache: 'no-store' });
            if (!response.ok) throw new Error('unavailable');
            const json = (await response.json()) as { items: Row[]; more?: number };
            return { items: json.items, more: json.more ?? 0 };
          },
          { force: force || navigating },
        );
        if (!stillShown()) return;
        setRows(body.items);
        setMore(body.more);
        pageRef.current = requestedPage;
        setPage(requestedPage);
        setState('ready');
      } catch {
        if (!stillShown()) return;
        setState((current) => (current === 'ready' ? current : 'error'));
      } finally {
        if (navigating && stillShown()) setLoadingPage(false);
      }
    },
    [tenantId, legalEntityId, stationId],
  );

  useEffect(() => {
    const token = {};
    activeRef.current = token;
    pageRef.current = FIRST_PAGE;
    const run = () => {
      if (activeRef.current === token) void refresh();
    };
    const first = window.setTimeout(run, 0);
    const timer = window.setInterval(run, REFRESH_MS);
    window.addEventListener('focus', run);
    return () => {
      if (activeRef.current === token) activeRef.current = null;
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener('focus', run);
    };
  }, [refresh]);

  if (!tenantId) return null;

  const unread = rows.filter((row) => isUnread(row)).length;
  const waiting = rows.length + more;
  const label =
    unread > 0
      ? t('Notifications, {count} new', { count: unread })
      : rows.length > 0
        ? t('Notifications, {count} waiting, none new', { count: waiting })
        : t('Notifications');

  const markAllRead = () => markAllOpened(rows);
  const goToPage = (nextPage: number) => {
    if (loadingPage || nextPage < FIRST_PAGE) return;
    void refresh({ page: nextPage });
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="shell-bell"
        aria-haspopup="dialog"
        aria-label={label}
        title={t('Notifications')}
        data-unread={unread > 0 || undefined}
        onClick={() => {
          setOpen(true);
          void refresh({ force: true });
        }}
      >
        <Icon name="bell" size="md" />
        {unread > 0 ? (
          <span className="shell-bell-badge" aria-hidden="true">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('Notifications')}
        size="sm"
        className="shell-bell-panel"
        returnFocus={() => buttonRef.current}
      >
        {state === 'loading' ? (
          <p className="today-note" role="status">
            {t('Checking…')}
          </p>
        ) : state === 'error' && rows.length === 0 ? (
          <p className="today-note" role="status">
            {t('Notifications could not be loaded. Try again in a moment.')}
          </p>
        ) : rows.length === 0 ? (
          <p className="today-note" role="status">
            {t('You’re all caught up.')}
          </p>
        ) : (
          <>
            <ul className="today-list" aria-busy={loadingPage}>
              {rows.map((row) => (
                <li key={row.id}>
                  <Link
                    className="today-row"
                    href={row.href}
                    data-unread={isUnread(row) || undefined}
                    onClick={() => {
                      markOpened(row, rows);
                      setOpen(false);
                    }}
                  >
                    <span className="today-row-text">
                      <span className="today-row-title">
                        {isUnread(row) ? (
                          <span className="visually-hidden">{t('New. ')}</span>
                        ) : null}
                        {row.title}
                      </span>
                    </span>
                    <Icon name="chevron-right" className="today-row-chevron" />
                  </Link>
                </li>
              ))}
            </ul>
            {page > FIRST_PAGE || more > 0 || unread > 0 ? (
              <div className="shell-bell-footer">
                {page > FIRST_PAGE || more > 0 ? (
                  <div className="shell-bell-page-actions" aria-label={t('Notification pages')}>
                    {page > FIRST_PAGE ? (
                      <button
                        type="button"
                        className="shell-bell-page-button"
                        disabled={loadingPage}
                        onClick={() => goToPage(page - 1)}
                      >
                        {t('Previous Items')}
                      </button>
                    ) : null}
                    {more > 0 ? (
                      <button
                        type="button"
                        className="shell-bell-page-button"
                        disabled={loadingPage}
                        onClick={() => goToPage(page + 1)}
                      >
                        {t('More items')}
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {unread > 0 ? (
                  <button type="button" className="shell-bell-markall" onClick={markAllRead}>
                    {t('Mark all as read')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </Modal>
    </>
  );
}
