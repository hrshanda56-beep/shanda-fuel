'use client';

/**
 * The "leave without saving?" question for guided flows and dialogs. The pieces live with `Modal`
 * (which uses them for `discardGuard`); they are re-exported here for screens that manage their
 * own open/close state.
 */
export {
  DiscardChangesDialog,
  DiscardContext,
  DiscardScope,
  useDiscardGuard,
  type DiscardGuard,
} from './modal';
