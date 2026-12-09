'use client';

import {
  createContext,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';

import { Icon } from './icons';
import { acquireModalLock, isTopmostModal } from './modal-lock';

export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export type ModalProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Actions row. Place the primary action last; it renders rightmost on wide screens. */
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /**
   * `drawer` slides in from the inline start edge (Product Shell menu).
   * `side` is a full-height task sheet at the inline end edge on wider
   * screens and a full-screen sheet on phones (record/receive forms).
   */
  presentation?: 'dialog' | 'sheet' | 'drawer' | 'side' | 'page';
  /**
   * With `presentation="page"` the content replaces the page body, in one centred card under a
   * "← All ..." link, exactly like the quotation and invoice guide. This is the text after the arrow.
   */
  backLabel?: string;
  /** `alertdialog` for confirmations that interrupt a workflow. */
  role?: 'dialog' | 'alertdialog';
  /** When false, Escape and backdrop clicks do nothing (e.g. while a command is pending). */
  dismissible?: boolean;
  /** Element to focus on open. Defaults to the first focusable element. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Fallback focus target on close when the opener did not keep focus (e.g. Safari clicks). */
  returnFocus?: () => HTMLElement | null | undefined;
  /** Content leading the title, e.g. a tone icon. */
  leading?: ReactNode;
  hideCloseButton?: boolean;
  className?: string;
  /**
   * For a guided flow or form that holds typed or chosen data: leaving it (the X, Escape, the back
   * link, or Back/Cancel on its first question) asks "Discard what you have entered?" once anything
   * was entered, and closes straight away when nothing was.
   */
  discardGuard?: boolean;
};

/**
 * Controlled accessible modal. Moves focus in, contains Tab, closes on
 * Escape, makes the rest of the page inert, locks scroll, and restores focus
 * to the opener. Renders centred on tablet/desktop and bottom-anchored on
 * phones; `presentation="sheet"` always renders as a bottom sheet and
 * `presentation="drawer"` as a full-height panel from the start edge.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  presentation = 'dialog',
  role = 'dialog',
  dismissible = true,
  initialFocusRef,
  returnFocus,
  leading,
  hideCloseButton = false,
  backLabel,
  className = '',
  discardGuard = false,
}: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const instanceId = useId().replace(/:/g, '');
  const titleId = `${slugify(title)}-${instanceId}-title`;
  const descriptionId = description ? `${slugify(title)}-${instanceId}-description` : undefined;

  const discard = useDiscardGuard();
  // Every way out of the modal goes through here, so a guarded one asks before throwing work away.
  const requestCloseRef = useRef<() => void>(() => {});

  // Keep latest callbacks without re-running the open/close effect.
  const onCloseRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);
  const returnFocusRef = useRef(returnFocus);
  useEffect(() => {
    onCloseRef.current = onClose;
    dismissibleRef.current = dismissible;
    returnFocusRef.current = returnFocus;
    requestCloseRef.current = discardGuard
      ? discard.guard(() => onCloseRef.current())
      : () => onCloseRef.current();
  });

  useEffect(() => {
    if (!open) return;
    const overlay = overlayRef.current;
    if (!overlay) return;

    const active = document.activeElement;
    const restoreTarget =
      active instanceof HTMLElement && active !== document.body
        ? active
        : (returnFocusRef.current?.() ?? null);

    // One shared lock: overlapping modals can close in any order without
    // leaving the page unscrollable or inert.
    // A page-style flow sits inside the page itself, so nothing is locked behind it.
    const releaseLock =
      presentation === 'page' ? () => {} : acquireModalLock(overlay, document.body);

    const frame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (panel) (initialFocusRef?.current ?? findInitialFocus(panel)).focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      // With one modal open over another (a question over a guided flow), only the top one answers.
      if (!isTopmostModal(overlay)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (dismissibleRef.current) requestCloseRef.current();
        return;
      }
      const panel = panelRef.current;
      if (event.key !== 'Tab' || !panel) return;

      const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusables.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      releaseLock();
      const target = restoreTarget?.isConnected ? restoreTarget : returnFocusRef.current?.();
      window.requestAnimationFrame(() => target?.focus());
    };
    // initialFocusRef is a ref object; its identity is stable for the modal's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pageMode = presentation === 'page' && open;
  // A guided flow replaces the page body while it is open; the page behind it stays mounted.
  useEffect(() => {
    if (!pageMode) return;
    const main = document.getElementById('main-content');
    main?.setAttribute('data-wizard-page', 'true');
    return () => main?.removeAttribute('data-wizard-page');
  }, [pageMode]);

  if (!open || typeof document === 'undefined') return null;

  const content =
    discardGuard && children !== undefined && children !== null ? (
      <DiscardContext.Provider value={discard.guard}>
        <DiscardScope discard={discard}>{children}</DiscardScope>
      </DiscardContext.Provider>
    ) : (
      children
    );
  const question = discardGuard ? discard.dialog : null;

  if (presentation === 'page') {
    const host = document.getElementById('main-content') ?? document.body;
    return (
      <>
        {createPortal(
          <div ref={overlayRef} className="wizard-page" data-modal-overlay="true">
            <div className="wizard-page-back">
              <button
                type="button"
                className="button button-quiet button-sm"
                onClick={() => requestCloseRef.current()}
                disabled={!dismissible}
              >
                ← {backLabel ? `All ${backLabel}` : 'Back'}
              </button>
            </div>
            <section
              ref={panelRef}
              className={`card wizard-page-card ${className}`.trim()}
              role={role}
              aria-label={title}
              tabIndex={-1}
            >
              {content}
              {footer ? <div className="dialog-footer">{footer}</div> : null}
            </section>
          </div>,
          host,
        )}
        {question}
      </>
    );
  }

  const sheet = presentation === 'sheet';
  const drawer = presentation === 'drawer';
  const side = presentation === 'side';

  return (
    <>
      {createPortal(
        <div
          ref={overlayRef}
          className={`dialog-backdrop ${sheet ? 'dialog-backdrop-sheet' : ''} ${drawer ? 'dialog-backdrop-drawer' : ''} ${side ? 'dialog-backdrop-side' : ''}`.trim()}
          data-modal-overlay="true"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && dismissibleRef.current)
              requestCloseRef.current();
          }}
        >
          <section
            ref={panelRef}
            className={`dialog-panel ${size !== 'md' ? `dialog-${size}` : ''} ${sheet ? 'bottom-sheet' : ''} ${drawer ? 'drawer' : ''} ${side ? 'side-sheet' : ''} ${className}`.trim()}
            role={role}
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            tabIndex={-1}
          >
            {sheet ? <span className="sheet-handle" aria-hidden="true" /> : null}
            <div className="dialog-heading">
              <div>
                {leading}
                <h2 id={titleId}>{title}</h2>
                {description ? <p id={descriptionId}>{description}</p> : null}
              </div>
              {hideCloseButton ? null : (
                <button
                  className="dialog-close"
                  type="button"
                  onClick={() => requestCloseRef.current()}
                  disabled={!dismissible}
                  aria-label={`Close ${title}`}
                >
                  <Icon name="close" size="md" />
                </button>
              )}
            </div>
            {children !== undefined && children !== null ? (
              <div className="dialog-body">{content}</div>
            ) : null}
            {footer ? <div className="dialog-footer">{footer}</div> : null}
          </section>
        </div>,
        document.body,
      )}
      {question}
    </>
  );
}

/**
 * Initial focus order: an explicit `data-autofocus` element, then the first
 * control in the body (so forms start where the user types), then the first
 * focusable anywhere (usually Close), then the panel itself.
 */
function findInitialFocus(panel: HTMLElement): HTMLElement {
  // An info "?" is never where typing should start: it would also open its tip on its own.
  const firstReal = (root: ParentNode | null | undefined) =>
    Array.from(root?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? []).find(
      (element) => !element.classList.contains('info-tip'),
    );
  return (
    panel.querySelector<HTMLElement>('[data-autofocus]') ??
    firstReal(panel.querySelector('.dialog-body')) ??
    firstReal(panel) ??
    panel
  );
}

export function slugify(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/**
 * The "leave without saving?" question shared by every guided flow and dialog that holds typed or
 * chosen data. When the person has typed or chosen anything, leaving by Back, Cancel, the X or
 * Escape asks first; when nothing was entered, the action runs straight away with no question.
 *
 * `guard(action)` returns the function to hand to those exits. Render `dialog` once in the screen
 * and wrap the form in `<DiscardScope discard={...}>`, which notices the typing.
 */
export type DiscardGuard = ReturnType<typeof useDiscardGuard>;

/**
 * Provided by a `Modal` that guards against losing typed data. A guided flow inside it reads this
 * so its own Back/Cancel on the first question asks the same question as the X and Escape do.
 */
export const DiscardContext = createContext<DiscardGuard['guard'] | null>(null);

export function useDiscardGuard() {
  const [pending, setPending] = useState<(() => void) | null>(null);
  const dirty = useRef(false);

  const guard = useCallback(
    (action: () => void) => () => {
      if (dirty.current) setPending(() => action);
      else action();
    },
    [],
  );
  const markDirty = useCallback(() => {
    dirty.current = true;
  }, []);
  const reset = useCallback(() => {
    dirty.current = false;
  }, []);

  const keepRef = useRef<HTMLButtonElement>(null);
  const dialog = (
    <DiscardChangesDialog
      open={pending !== null}
      keepRef={keepRef}
      onKeep={() => setPending(null)}
      onDiscard={() => {
        const action = pending;
        setPending(null);
        reset();
        action?.();
      }}
    />
  );
  return { guard, dialog, markDirty, reset };
}

/**
 * Wraps a form: any typing or choosing inside it marks it as holding changes. It starts clean each
 * time it is mounted and is clean again when it goes away (saved or discarded).
 */
export function DiscardScope({
  discard,
  children,
}: {
  discard: Pick<DiscardGuard, 'markDirty' | 'reset'>;
  children: ReactNode;
}) {
  const { markDirty, reset } = discard;
  useEffect(() => {
    reset();
    return reset;
  }, [reset]);
  return (
    <div style={{ display: 'contents' }} onInput={markDirty} onChange={markDirty}>
      {children}
    </div>
  );
}

export function DiscardChangesDialog({
  open,
  keepRef,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  keepRef: React.RefObject<HTMLButtonElement | null>;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onKeep}
      title="Discard what you have entered?"
      description="Your changes will be lost."
      role="alertdialog"
      size="sm"
      initialFocusRef={keepRef}
      footer={
        <>
          <button type="button" className="button button-secondary" onClick={onDiscard}>
            Discard
          </button>
          <button type="button" className="button button-primary" ref={keepRef} onClick={onKeep}>
            Keep editing
          </button>
        </>
      }
    />
  );
}
