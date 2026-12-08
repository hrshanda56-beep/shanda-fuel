import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Fails if the local step-up fallback becomes reachable without its gate: the server branch must
 * be behind the loopback-aware guard, and both screens may skip Clerk's check only through the
 * shared browser gate.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('local step-up fallback wiring', () => {
  it('the server accepts a step-up without Clerk only behind the request-aware guard', () => {
    const source = read('src/modules/identity/step-up.ts');
    expect(source).toContain('isLocalStepUpFallbackAllowed(input.request)');
    // The bare environment check must not be used on its own to skip Clerk.
    expect(source).not.toMatch(/isLocalDevBypassEnabled\(\)/);
    // The branch that skips Clerk comes before the Clerk MFA lookup and only inside that guard.
    const guard = source.indexOf('isLocalStepUpFallbackAllowed(input.request)');
    const clerkCall = source.indexOf('clerkUserHasMfa(');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(clerkCall);
  });

  it.each(['src/modules/setup/ui/step-up-dialog.tsx', 'src/modules/forecourt/ui/lock-days.ts'])(
    '%s skips Clerk only through the shared browser gate',
    (file) => {
      const source = read(file);
      expect(source).toContain('clientStepUpFallbackAllowed(');
      expect(source).toContain('nodeEnv: process.env.NODE_ENV');
      // No direct "Clerk not loaded" branch outside the gate.
      expect(source).not.toMatch(/!\s*clerk\.loaded/);
      expect(source).not.toMatch(/clerk\.loaded\s*\?/);
    },
  );
});
