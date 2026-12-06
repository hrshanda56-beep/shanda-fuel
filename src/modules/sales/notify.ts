import { escapeHtml, renderEmail } from '../../platform/email/layout';
import { STATION_COUNT_OPTIONS, type SalesEnquiryInput } from './contracts';

/** The email the platform operator gets when someone asks to talk to sales. Pure; sends nothing. */
export function buildSalesEnquiryEmail(input: {
  enquiry: Omit<SalesEnquiryInput, 'website'>;
  logoUrl: string;
}): { subject: string; text: string; html: string } {
  const { enquiry } = input;
  const stations =
    STATION_COUNT_OPTIONS.find((option) => option.value === enquiry.stationCount)?.label ??
    enquiry.stationCount;
  const rows: [string, string][] = [
    ['Name', enquiry.contactName],
    ['Company', enquiry.companyName],
    ['Email', enquiry.email],
    ['Phone', enquiry.phone ?? 'Not given'],
    ['Stations', stations],
    ['Message', enquiry.message ?? 'None'],
  ];
  const { text, html } = renderEmail({
    logoUrl: input.logoUrl,
    heading: 'New sales enquiry',
    subheading: enquiry.companyName,
    bodyText: rows.map(([label, value]) => `${label}: ${value}`).join('\n'),
    bodyHtml: `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:15px;line-height:1.5">${rows
      .map(
        ([label, value]) =>
          `<tr><td style="padding:4px 12px 4px 0;color:#52625d;vertical-align:top;white-space:nowrap">${escapeHtml(label)}</td><td style="padding:4px 0;white-space:pre-wrap">${escapeHtml(value)}</td></tr>`,
      )
      .join('')}</table>`,
    footer: 'Reply to this person directly. Mark the enquiry handled with pnpm ops:sales.',
  });
  return {
    subject: `Sales enquiry: ${enquiry.companyName.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()}`,
    text,
    html,
  };
}
