import 'server-only';

// Staff accounts are never created by public sign-up: they join by invitation or a manager-issued
// code. DEC-060 adds one separate path (a new organisation owner signs up and is held pending
// approval); it does not relax this rule for staff.
export const AUTH_SECURITY_POLICY = {
  publicSignUpDisabled: true,
  strongAuthenticationMode: 'fail-closed-until-verified' as const,
  privilegedStepUpRequired: true,
} as const;
