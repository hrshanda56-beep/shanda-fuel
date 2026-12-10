import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/design-system/icons';
import { SectionCard } from '@/design-system/section-card';
import styles from './release-notes.module.css';

/** Two letters for a round monogram: "Tendai Moyo" becomes "TM". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : (parts[0]?.[1] ?? '');
  return `${first}${last}`.toUpperCase();
}

/**
 * A section card for the register and stamp screens: the shared card, dressed with a softer shadow,
 * a hairline under the heading and an optional count beside the title.
 */
export function PanelCard({
  id,
  title,
  note,
  action,
  count,
  children,
}: {
  id: string;
  title: string;
  note?: ReactNode;
  action?: ReactNode;
  count?: number;
  children?: ReactNode;
}) {
  return (
    <SectionCard
      id={id}
      className={styles.panel}
      title={
        <span className={styles.panelTitle}>
          {title}
          {count !== undefined && count > 0 ? (
            <span className={styles.count} aria-label={`${count} saved`}>
              {count}
            </span>
          ) : null}
        </span>
      }
      note={note}
      action={action}
    >
      {children}
    </SectionCard>
  );
}

export function PanelRows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className={styles.pRows} aria-label={label}>
      {children}
    </ul>
  );
}

/**
 * One saved item: a round mark on the left (initials or an icon), the name with an optional status,
 * a quiet dot-separated line of details, and the Edit button at the end.
 */
export function PanelRow({
  mark,
  icon,
  title,
  plate = false,
  badge,
  details,
  aside,
  muted = false,
}: {
  /** Initials for a person. */
  mark?: string;
  /** An icon for a thing, such as a truck or a depot. */
  icon?: IconName;
  title: string;
  /** Shows the title as a number plate. */
  plate?: boolean;
  badge?: ReactNode;
  details?: ReadonlyArray<string | null | undefined | false>;
  aside?: ReactNode;
  /** A row that is no longer in use reads fainter. */
  muted?: boolean;
}) {
  const shown = (details ?? []).filter((d): d is string => Boolean(d));
  return (
    <li className={`${styles.pRow} ${muted ? styles.pRowMuted : ''}`.trim()}>
      <span className={styles.pMark} aria-hidden="true">
        {mark ? mark : icon ? <Icon name={icon} /> : null}
      </span>
      <div className={styles.pMain}>
        <span className={styles.pTitleLine}>
          <span className={plate ? styles.pPlate : styles.pTitle}>{title}</span>
          {badge}
        </span>
        {shown.length > 0 ? (
          <span className={styles.pMeta}>
            {shown.map((text, at) => (
              <span key={`${at}-${text}`}>{text}</span>
            ))}
          </span>
        ) : null}
      </div>
      {aside ? <div className={styles.pSide}>{aside}</div> : null}
    </li>
  );
}

/** A calm empty card body with a small icon, so an empty list still looks finished. */
export function PanelEmpty({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className={styles.pEmpty}>
      <span className={styles.pEmptyIcon} aria-hidden="true">
        <Icon name={icon} />
      </span>
      <p>{children}</p>
    </div>
  );
}
