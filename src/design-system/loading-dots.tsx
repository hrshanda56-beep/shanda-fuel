import type { CSSProperties } from 'react';

import type { RememberedBrand } from './brand-memory';
import styles from './loading-dots.module.css';

export type LoadingDotsSize = 'sm' | 'md' | 'lg';

/**
 * The app's one loading animation: three dots that rise and settle in turn, after Motion's
 * "jumping dots" example (each dot lifts and falls with an ease-in-out over 0.8 s, mirrored, the
 * last dot leading by 0.2 s). Every loading state uses it: whole pages (`lg`), regions of a page
 * (`md`) and inline spots such as a busy button (`sm`).
 *
 * The colour is the company's own once it is known (`brand`, or the `--loading-brand` property
 * that brand memory sets on the page), the app's brand colour before that. `tone="current"` takes
 * the surrounding text colour instead, for dots that sit inside a coloured button.
 *
 * It is plain CSS, not a Motion component: loading screens are drawn on the server, so CSS starts
 * moving at once while a script would wait for the page's JavaScript.
 *
 * It is decoration: the loading words for screen readers live beside it, so this is hidden from
 * them. Page and region dots appear only after a short delay so quick loads never flash them;
 * inline dots show at once, because the person has just pressed something.
 */
export function LoadingDots({
  brand,
  size = 'lg',
  tone = 'brand',
  delay = size !== 'sm',
}: {
  brand?: RememberedBrand | null;
  size?: LoadingDotsSize;
  tone?: 'brand' | 'current';
  delay?: boolean;
}) {
  const style =
    tone === 'brand' && brand?.colour
      ? ({ '--dots-colour': brand.colour } as CSSProperties)
      : undefined;
  const className = [
    styles.stage,
    styles[size],
    tone === 'current' ? styles.current : '',
    delay ? styles.delayed : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={className} style={style} aria-hidden="true" data-testid="loading-dots">
      {[0, 1, 2].map((dot) => (
        <span key={dot} className={styles.slot}>
          <span className={styles.dot} />
          {size === 'sm' ? null : <span className={styles.shadow} />}
        </span>
      ))}
    </span>
  );
}
