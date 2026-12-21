// Names as they are on the NIN slip: Surname, First name, and a Middle name when the slip has one.
import { z } from 'zod';

const tidy = (s: string) => s.normalize('NFC').replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();
const LETTERS = /^\p{L}[\p{L}\p{M}' -]*$/u;

const required = (label: string) =>
  z.string().transform(tidy).pipe(
    z.string()
      .min(2, `Enter your ${label}`)
      .max(60, `The ${label} is too long`)
      .regex(LETTERS, `The ${label} can only have letters, spaces, hyphens and apostrophes`)
  );

export const firstName = required('first name');
export const lastName = required('surname');

/** Optional: missing means "not given" (older app versions), empty means "no middle name". */
export const middleName = z.string().transform(tidy).pipe(
  z.string()
    .max(60, 'The middle name is too long')
    .refine((s) => s === '' || LETTERS.test(s), 'The middle name can only have letters, spaces, hyphens and apostrophes')
).optional();
