/**
 * Checks a birthdate typed as YYYY-MM-DD. Returns an error message for the
 * user, or null when the date is valid.
 */
export function birthdateError(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return 'Use the format YYYY-MM-DD, for example 2021-04-15.';

  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const isRealDate =
    date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  if (!isRealDate) return "That date doesn't exist. Please check the month and day.";

  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  if (date.getTime() > todayUtc) return "The birthdate can't be in the future.";
  if (y < 1900) return 'Please check the year.';

  return null;
}

/** Age in whole years on today's date. */
export function ageInYears(birthdate: string): number {
  const [y, m, d] = birthdate.split('-').map(Number);
  const now = new Date();
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age;
}

/** "Under 1", "1 year old", "4 years old". */
export function formatAge(birthdate: string): string {
  const years = ageInYears(birthdate);
  if (years < 1) return 'Under 1';
  return years === 1 ? '1 year old' : `${years} years old`;
}
