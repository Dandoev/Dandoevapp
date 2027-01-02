/** Check a YYYY-MM-DD birthday: a real date, and 18 to 100 years old on today's date. */
export function readBirthday(value: string, now = new Date()): { date: Date; error?: undefined } | { date?: undefined; error: string } {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return { error: 'Check the date of birth.' };
  let age = now.getUTCFullYear() - date.getUTCFullYear();
  if (now.getUTCMonth() < date.getUTCMonth() || (now.getUTCMonth() === date.getUTCMonth() && now.getUTCDate() < date.getUTCDate())) age--;
  if (age < 18) return { error: 'You must be 18 or older to use DandoEv.' };
  if (age > 100) return { error: 'Check the date of birth.' };
  return { date };
}
