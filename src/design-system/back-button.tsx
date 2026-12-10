import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from './icons';

/**
 * The one way back. An arrow with no text, sitting in the same row as the page heading.
 * `label` is what a screen reader says ("All tanks"); it is never drawn.
 * Give `href` to go to another page, or `onClick` to leave a screen that lives inside this one.
 */
export type BackButtonProps = {
  label: string;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
};

export function BackButton({ label, href, onClick, disabled }: BackButtonProps) {
  const face: ReactNode = <Icon name="arrow-left" size="md" />;
  if (href && !disabled) {
    return (
      <Link className="back-button" href={href} aria-label={label} title={label}>
        {face}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className="back-button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {face}
    </button>
  );
}
