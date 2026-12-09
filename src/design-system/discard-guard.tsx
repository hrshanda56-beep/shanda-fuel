'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { Modal } from './modal';
import { Button } from './primitives';

/**
 * The "leave without saving?" question shared by every guided flow and dialog that holds typed or
 * chosen data. When the person has typed or chosen anything, leaving by Back, Cancel, the X or
 * Escape asks first; when nothing was entered, the action runs straight away with no question.
 *
 * `guard(action)` returns the function to hand to those exits. Render `dialog` once in the screen
 * and wrap the form in `<DiscardScope discard={...}>`, which notices the typing.
 */
export type DiscardGuard = ReturnType<typeof useDiscardGuard>;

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
          <Button variant="secondary" onClick={onDiscard}>
            Discard
          </Button>
          <Button variant="primary" ref={keepRef} onClick={onKeep}>
            Keep editing
          </Button>
        </>
      }
    />
  );
}
