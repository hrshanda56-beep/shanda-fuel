import { z } from 'zod';

/** What a new organisation owner tells us. The organisation address is never chosen here. */
export const organisationSignupSchema = z.object({
  organisationName: z.string().trim().min(2, 'Enter your company name').max(120),
  ownerName: z.string().trim().min(2, 'Enter your name').max(120),
  firstStationName: z.string().trim().min(1, 'Enter your station name').max(160),
});

export type OrganisationSignupInput = z.infer<typeof organisationSignupSchema>;

export type OrganisationSignupState =
  { status: 'NONE' } | { status: 'PENDING' | 'APPROVED' | 'REJECTED'; organisationName: string };
