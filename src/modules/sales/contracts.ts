import { z } from 'zod';
import { PHONE_MESSAGE, isValidPhone } from '../../platform/validation/phone';

export const STATION_COUNT_OPTIONS = [
  { value: '1', label: 'Just one' },
  { value: '2-5', label: '2 to 5' },
  { value: '6-25', label: '6 to 25' },
  { value: '26+', label: 'More than 25' },
] as const;

const stationCounts = STATION_COUNT_OPTIONS.map((option) => option.value) as [string, ...string[]];

/** What someone tells us when they ask to talk to sales. No account is needed. */
export const salesEnquirySchema = z.object({
  contactName: z.string().trim().min(2, 'Enter your name').max(120),
  companyName: z.string().trim().min(2, 'Enter your company name').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(320),
  phone: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine((value) => isValidPhone(value), PHONE_MESSAGE),
  stationCount: z.enum(stationCounts),
  message: z
    .string()
    .trim()
    .max(2000, 'Keep your message under 2000 characters')
    .optional()
    .transform((value) => (value ? value : undefined)),
  /** A hidden field real people never fill in. A value here means a bot. */
  website: z.string().max(200).optional(),
});

export type SalesEnquiryInput = z.infer<typeof salesEnquirySchema>;
