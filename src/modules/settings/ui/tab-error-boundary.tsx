'use client';

import { Component, type ReactNode } from 'react';

import { Button, ErrorState } from '@/design-system/primitives';

/**
 * Catches a failure inside one Settings tab so the page header and the left sub-menu stay usable.
 * The parent keys it by tab, so choosing another tab starts with a fresh boundary.
 */
export class SettingsTabErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorState
        layout="block"
        title="This page could not be loaded"
        message="Try again, or choose another section from the menu."
        action={
          <Button variant="primary" onClick={() => this.setState({ failed: false })}>
            Try again
          </Button>
        }
      />
    );
  }
}
