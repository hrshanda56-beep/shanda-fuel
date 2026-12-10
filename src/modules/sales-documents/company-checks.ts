/** The checks behind the "Your company details" guide. Pure, so they are tested alone. Keys are element ids. */

import {
  DAYS_MESSAGE,
  EMAIL_MESSAGE,
  PHONE_MESSAGE,
  isValidDays,
  isValidEmail,
  isValidPhone,
} from './field-rules';

export type Errors = Record<string, string>;

export function checkCompanyName(name: string, email: string, phone = ''): Errors {
  const errors: Errors = {};
  if (!name.trim()) errors['sd-c-name'] = 'Enter the name to print at the top of your documents.';
  if (!isValidEmail(email)) errors['sd-c-email'] = EMAIL_MESSAGE;
  if (!isValidPhone(phone)) errors['sd-c-phone'] = PHONE_MESSAGE;
  return errors;
}

export function checkCompanyTax(
  label: string,
  rate: string,
  tin = '',
  registrationNumber = '',
): Errors {
  const errors: Errors = {};
  if (tin.trim().length > 60) errors['sd-c-tin'] = 'Use 60 characters or fewer.';
  if (registrationNumber.trim().length > 60) errors['sd-c-regno'] = 'Use 60 characters or fewer.';
  if (!label.trim()) errors['sd-c-taxlabel'] = 'Name your tax, for example VAT.';
  const value = rate.trim().replace(/,/g, '');
  if (value) {
    const number = Number(value);
    if (!/^\d+(?:\.\d+)?$/.test(value) || number > 100) {
      errors['sd-c-rate'] = 'Enter a percentage between 0 and 100, for example 15.';
    }
  }
  return errors;
}

export function checkCompanyNumbers(
  quotation: string,
  invoice: string,
  receipt: string,
  validDays: string,
  dueDays: string,
): Errors {
  const errors: Errors = {};
  if (!quotation.trim()) errors['sd-c-qt'] = 'Enter the letters quotation numbers start with.';
  if (!invoice.trim()) errors['sd-c-inv'] = 'Enter the letters invoice numbers start with.';
  if (!receipt.trim()) errors['sd-c-rc'] = 'Enter the letters receipt numbers start with.';
  if (!isValidDays(validDays)) errors['sd-c-valid'] = DAYS_MESSAGE;
  if (!isValidDays(dueDays)) errors['sd-c-due'] = DAYS_MESSAGE;
  return errors;
}
