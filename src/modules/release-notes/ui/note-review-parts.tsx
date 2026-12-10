import { useId, type ReactNode } from 'react';
import { Icon } from '@/design-system/icons';
import { Button } from '@/design-system/primitives';
import styles from './release-notes.module.css';

/**
 * The check screen of a release note: a few quiet groups that stay closed until tapped, so only
 * the headings show at first. Each line inside still jumps to its own question.
 */
export function ReviewSection({
  title,
  peek,
  open,
  onToggle,
  children,
}: {
  title: string;
  /** One short, muted hint beside the heading while the group is closed. */
  peek?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.reviewSection} data-open={open ? 'true' : 'false'}>
      <h3 className={styles.reviewHead}>
        <button
          type="button"
          className={styles.reviewToggle}
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
        >
          <span className={styles.reviewTitle}>{title}</span>
          {peek ? <span className={styles.reviewPeek}>{peek}</span> : null}
          <Icon name="chevron-down" className={styles.reviewCaret} />
        </button>
      </h3>
      {/* Closed groups stay in the page so they can slide, but cannot be tabbed into. */}
      <div id={id} className={styles.reviewBody} inert={!open}>
        <div className={styles.reviewLines}>{children}</div>
      </div>
    </section>
  );
}

export function ReviewLine({
  label,
  onChange,
  children,
}: {
  label: string;
  onChange?: () => void;
  children: ReactNode;
}) {
  const body = (
    <>
      <span className={styles.reviewLabel}>{label}</span>
      <span className={styles.reviewValue}>{children}</span>
      {onChange ? <Icon name="chevron-right" className={styles.reviewChevron} /> : null}
    </>
  );
  // With a handler the whole row is the control: one tap to change that answer. Without one it
  // is a plain read-only line, with no arrow.
  return onChange ? (
    <button type="button" className={styles.reviewLine} onClick={onChange}>
      {body}
    </button>
  ) : (
    <div className={styles.reviewLine}>{body}</div>
  );
}

/** Small actions that belong to a group, such as adding another product. */
export function ReviewFoot({ children }: { children: ReactNode }) {
  return <div className={styles.reviewFoot}>{children}</div>;
}

/** A clear, easy-to-spot way to go over a saved draft one question at a time. */
export function WalkButton({ onClick }: { onClick: () => void }) {
  return (
    <div className={styles.walkRow}>
      <Button variant="secondary" onClick={onClick}>
        Step by step
        <Icon name="arrow-right" />
      </Button>
    </div>
  );
}
