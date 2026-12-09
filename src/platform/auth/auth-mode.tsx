'use client';

import { createContext, useContext, type ReactNode } from 'react';

const ClerkAvailabilityContext = createContext(true);

export function ClerkAvailabilityProvider({
  clerkAvailable,
  children,
}: {
  clerkAvailable: boolean;
  children: ReactNode;
}) {
  return (
    <ClerkAvailabilityContext.Provider value={clerkAvailable}>
      {children}
    </ClerkAvailabilityContext.Provider>
  );
}

export function useClerkAvailable() {
  return useContext(ClerkAvailabilityContext);
}
