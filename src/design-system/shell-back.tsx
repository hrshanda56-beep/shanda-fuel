'use client';

import { useEffect, useId, useSyncExternalStore } from 'react';
import { BackButton, type BackButtonProps } from './back-button';

/**
 * The one back arrow of the product. A page says where "back" goes by rendering `<ShellBack />`;
 * the shell draws the arrow in its top bar, in the same row as the page title. When a screen opens
 * on top of a page that has its own (a guided flow, for example), the newest one is the one shown.
 */
type Entry = { id: string; props: BackButtonProps };

let entries: Entry[] = [];
let current: BackButtonProps | null = null;
const listeners = new Set<() => void>();

function publish() {
  current = entries.length > 0 ? entries[entries.length - 1]!.props : null;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Renders nothing itself: it tells the shell where back goes while this page is on screen. */
export function ShellBack(props: BackButtonProps) {
  const id = useId();
  const { label, href, onClick, disabled } = props;
  useEffect(() => {
    const next: Entry = { id, props: { label, href, onClick, disabled } };
    const index = entries.findIndex((entry) => entry.id === id);
    if (index === -1) entries = [...entries, next];
    else entries = entries.map((entry, at) => (at === index ? next : entry));
    publish();
  }, [id, label, href, onClick, disabled]);
  useEffect(
    () => () => {
      entries = entries.filter((entry) => entry.id !== id);
      publish();
    },
    [id],
  );
  return null;
}

/** Placed once, in the shell's title row. */
export function ShellBackHost() {
  const props = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
  return props ? <BackButton {...props} /> : null;
}
