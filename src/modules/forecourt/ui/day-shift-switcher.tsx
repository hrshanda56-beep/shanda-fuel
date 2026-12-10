'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { FloatingMenuList } from '../../../design-system/floating-menu-list';
import { Icon } from '../../../design-system/icons';
import { StatusBadge } from '../../../design-system/primitives';
import { dailyOperationsProblem } from './daily-operations-state';
import { dailyDayHref, overviewApiHref } from './daily-href';
import { dayShiftRows, type DayShiftRow, type StepOverview } from './next-step';

type Props = Readonly<{
  tenantId: string;
  stationId: string;
  businessDayId: string;
  /** The shift whose screen this is shown on. */
  currentShiftId: string;
  /** The current shift's name and times, as the page heading shows them: `Night shift · 19:33 – 07:33`. */
  heading: string;
  /** True while there are figures not saved yet: moving to another shift waits until they are. */
  unsaved: boolean;
}>;

/** The words on the menu's rows are lower-case in places: capitalise them for the badge. */
function badgeText(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The shift name in the screen heading. On a day with two or more shifts it is a button that opens a
 * short list of them, each with where it stands: an opened shift goes to its screen, one not yet
 * opened can be started from here (the server still refuses one that is too early or overlaps
 * another, and says why). On a one-shift day, or when the list cannot load, it is plain text.
 */
export function DayShiftSwitcher({
  tenantId,
  stationId,
  businessDayId,
  currentShiftId,
  heading,
  unsaved,
}: Props) {
  const [overview, setOverview] = useState<StepOverview | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLElement | null>(null);
  const menuId = useId();

  const load = useCallback(async () => {
    try {
      const response = await fetch(overviewApiHref({ tenantId, stationId, businessDayId }), {
        cache: 'no-store',
      });
      setOverview(response.ok ? ((await response.json()) as StepOverview) : null);
    } catch {
      setOverview(null);
    }
  }, [tenantId, stationId, businessDayId]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const dismiss = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (!buttonRef.current?.contains(target) && !listRef.current?.contains(target)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);

  const rows = overview
    ? dayShiftRows(overview, { tenantId, stationId }, () => crypto.randomUUID())
    : [];
  if (rows.length < 2) return <span>{heading}</span>;

  // Another shift that is waiting on the person (report sent, meters closed) gets a dot on the button.
  const needsAttention = rows.some(
    (row) => row.key !== currentShiftId && (row.tone === 'pending' || row.tone === 'warning'),
  );

  function focusItem(index: number) {
    const nodes = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [],
    );
    if (nodes.length) nodes[(index + nodes.length) % nodes.length]?.focus();
  }

  function onMenuKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    const nodes = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [],
    );
    const index = nodes.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusItem(index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusItem(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusItem(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusItem(-1);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  }

  async function start(action: NonNullable<DayShiftRow['action']>) {
    setBusy(true);
    setError(undefined);
    try {
      const response = await fetch('/api/forecourt/commands', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `day-shifts-${action.commandType}-${action.subjectId}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ commandType: action.commandType, ...action.values }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          message?: string;
          code?: string;
          details?: Record<string, unknown>;
        };
        throw new Error(
          dailyOperationsProblem(response.status, body.code, body.message, {
            details: body.details,
            stationId,
            tenantId,
          }).message,
        );
      }
      // The new shift needs its opening readings, which its own screen asks for first.
      window.location.assign(
        dailyDayHref({
          tenantId,
          stationId,
          businessDayId: String(action.values.businessDayId),
          shiftId: String(action.values.shiftId),
        }),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not go through.');
      setOpen(true);
      await load();
      setBusy(false);
    }
  }

  return (
    <span className="shift-switcher">
      <button
        ref={buttonRef}
        type="button"
        className="shift-switcher-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`${heading}. Switch shift`}
        onClick={() => {
          setError(undefined);
          setOpen((current) => !current);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span>{heading}</span>
        {needsAttention ? (
          <span
            className="shift-switcher-dot"
            role="img"
            aria-label="The other shift needs attention"
          />
        ) : null}
        <Icon name="chevron-down" />
      </button>
      {error && !open ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : null}
      {open ? (
        <FloatingMenuList
          as="ul"
          anchorRef={buttonRef}
          onElement={(node) => {
            listRef.current = node;
          }}
          onDismiss={dismiss}
          className="action-menu-list shift-switcher-list"
          role="menu"
          id={menuId}
          onKeyDown={onMenuKeyDown}
        >
          {rows.map((row) => {
            const here = row.key === currentShiftId;
            const at = row.heading.indexOf(' · ');
            const name = at < 0 ? row.heading : row.heading.slice(0, at);
            const times = at < 0 ? null : row.heading.slice(at + 3);
            const note = row.action && unsaved ? 'Save your changes first.' : row.note;
            const body = (
              <>
                <span className="shift-switcher-text">
                  <strong>
                    {here ? '✓ ' : ''}
                    {row.action ? (row.startLabel ?? name) : name}
                  </strong>
                  {times ? <small>{times}</small> : null}
                  {note ? <small className="panel-detail">{note}</small> : null}
                </span>
                <StatusBadge tone={here ? 'informational' : row.tone}>
                  {here ? 'This shift' : badgeText(row.status)}
                </StatusBadge>
              </>
            );
            return (
              <li role="none" key={row.key}>
                {row.action ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="action-menu-item shift-switcher-item"
                    tabIndex={-1}
                    disabled={busy || unsaved || row.blocked}
                    onClick={() => {
                      setOpen(false);
                      void start(row.action!);
                    }}
                  >
                    {body}
                  </button>
                ) : here || !row.link ? (
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={here}
                    className="action-menu-item shift-switcher-item"
                    tabIndex={-1}
                    onClick={() => setOpen(false)}
                  >
                    {body}
                  </button>
                ) : (
                  <a
                    role="menuitem"
                    className="action-menu-item shift-switcher-item"
                    href={row.link.href}
                    tabIndex={-1}
                    onClick={(event) => {
                      if (unsaved) {
                        event.preventDefault();
                        setError('Save your changes first, then switch shift.');
                        setOpen(false);
                      }
                    }}
                  >
                    {body}
                  </a>
                )}
              </li>
            );
          })}
        </FloatingMenuList>
      ) : null}
    </span>
  );
}
