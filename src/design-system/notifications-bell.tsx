'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useOpenedRows } from '../app/_overview/use-opened-rows';
import { Icon } from './icons';
import { Modal } from './modal';

type Row = Readonly<{ id: string; title: string; detail?: string; href: string }>;

type Scope = Readonly<{ tenantId?: string; legalEntityId?: string; stationId?: string }>;

/** How often the bell looks again while the page stays open. */
const REFRESH_MS = 120_000;
const FIRST_PAGE = 1;

/**
 * The bell in the header, on every page. It lists what is waiting for this person and shows a dot
 * with a count of what they have not opened yet. "Opened" is remembered in this browser only.
 */
export function NotificationsBell({ scope }: { scope: Scope }) {
  const { tenantId, legalEntityId, stationId } = scope;
  const [rows, setRows] = useState<readonly Row[]>([]);
  const [more, setMore] = useState(0);
  const [page, setPage] = useState(FIRST_PAGE);
  const [loadingPage, setLoadingPage] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pageRef = useRef(FIRST_PAGE);
  const { isUnread, markOpened, markAllOpened } = useOpenedRows();

  const refresh = useCallback(
    async (signal?: AbortSignal, requestedPage = pageRef.current) => {
      if (!tenantId) return;
      const navigating = requestedPage !== pageRef.current;
      if (navigating) setLoadingPage(true);
      const params = new URLSearchParams({ tenantId });
      if (legalEntityId) params.set('legalEntityId', legalEntityId);
      if (stationId) params.set('stationId', stationId);
      params.set('page', String(requestedPage));
      try {
        const response = await fetch(`/api/notifications?${params}`, {
          cache: 'no-store',
          signal,
        });
        if (!response.ok) throw new Error('unavailable');
        const body = (await response.json()) as { items: Row[]; more?: number };
        setRows(body.items);
        setMore(body.more ?? 0);
        pageRef.current = requestedPage;
        setPage(requestedPage);
        setState('ready');
      } catch {
        if (signal?.aborted) return;
        setState((current) => (current === 'ready' ? current : 'error'));
      } finally {
        if (navigating) setLoadingPage(false);
      }
    },
    [tenantId, legalEntityId, stationId],
  );

  useEffect(() => {
    pageRef.current = FIRST_PAGE;
    const controller = new AbortController();
    const first = window.setTimeout(() => void refresh(controller.signal), 0);
    const timer = window.setInterval(() => void refresh(controller.signal), REFRESH_MS);
    const onFocus = () => void refresh(controller.signal);
    window.addEventListener('focus', onFocus);
    return () => {
      controller.abort();
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  if (!tenantId) return null;

  const unread = rows.filter((row) => isUnread(row)).length;
  const waiting = rows.length + more;
  const label =
    unread > 0
      ? `Notifications, ${unread} new`
      : rows.length > 0
        ? `Notifications, ${waiting} waiting, none new`
        : 'Notifications';

  const markAllRead = () => markAllOpened(rows);
  const goToPage = (nextPage: number) => {
    if (loadingPage || nextPage < FIRST_PAGE) return;
    void refresh(undefined, nextPage);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="shell-bell"
        aria-haspopup="dialog"
        aria-label={label}
        title="Notifications"
        data-unread={unread > 0 || undefined}
        onClick={() => {
          setOpen(true);
          void refresh();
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
        title="Notifications"
        size="sm"
        className="shell-bell-panel"
        returnFocus={() => buttonRef.current}
      >
        {state === 'loading' ? (
          <p className="today-note" role="status">
            Checking…
          </p>
        ) : state === 'error' && rows.length === 0 ? (
          <p className="today-note" role="status">
            Notifications could not be loaded. Try again in a moment.
          </p>
        ) : rows.length === 0 ? (
          <p className="today-note" role="status">
            You’re all caught up.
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
                        {isUnread(row) ? <span className="visually-hidden">New. </span> : null}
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
                  <div className="shell-bell-page-actions" aria-label="Notification pages">
                    {page > FIRST_PAGE ? (
                      <button
                        type="button"
                        className="shell-bell-page-button"
                        disabled={loadingPage}
                        onClick={() => goToPage(page - 1)}
                      >
                        Previous Items
                      </button>
                    ) : null}
                    {more > 0 ? (
                      <button
                        type="button"
                        className="shell-bell-page-button"
                        disabled={loadingPage}
                        onClick={() => goToPage(page + 1)}
                      >
                        More Items
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {unread > 0 ? (
                  <button type="button" className="shell-bell-markall" onClick={markAllRead}>
                    Mark all as read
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
