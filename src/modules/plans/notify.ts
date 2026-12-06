import { escapeHtml, renderEmail } from '../../platform/email/layout';
import { PLANS, type PlanKey } from './tiers';

/** The email the platform operator gets when an owner switches plan, so it can be invoiced. */
export function buildPlanChangeEmail(input: {
  organisationName: string;
  from: PlanKey;
  to: PlanKey;
  logoUrl: string;
}): { subject: string; text: string; html: string } {
  const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const org = clean(input.organisationName);
  const line = `${org} moved from ${PLANS[input.from].label} to ${PLANS[input.to].label}. Changed by its owner.`;
  const { text, html } = renderEmail({
    logoUrl: input.logoUrl,
    heading: 'Plan changed',
    subheading: org,
    bodyText: `${line}\nIt is in effect now. Invoice it by hand, then run pnpm ops:plans.`,
    bodyHtml: `<p style="font-size:15px;line-height:1.5">${escapeHtml(line)}</p><p style="font-size:15px;line-height:1.5">It is in effect now. Invoice it by hand, then run <code>pnpm ops:plans</code>.</p>`,
    footer: 'Sent to the platform operator.',
  });
  return { subject: `Plan change: ${org} to ${PLANS[input.to].label}`, text, html };
}
