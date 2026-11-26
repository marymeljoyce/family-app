// Pure logic for the activity logging form: choices, validation, and the
// arguments for public.log_activity. No React Native imports, so Deno can test
// it (src/lib/logInput.test.ts).

export const TIME_TYPES = [
  { value: 'one_on_one', label: 'One-on-one' },
  { value: 'family', label: 'Family time' },
  { value: 'couple', label: 'Couple time' },
  { value: 'personal', label: 'Personal time' },
  { value: 'work', label: 'Work' },
  { value: 'school', label: 'School' },
  { value: 'other', label: 'Other' },
] as const;

export type TimeType = (typeof TIME_TYPES)[number]['value'];

export const INVOLVEMENTS = [
  { value: 'parent_led', label: 'A parent led it' },
  { value: 'parent_present', label: 'A parent was there' },
  { value: 'independent', label: 'On their own' },
] as const;

export type Involvement = (typeof INVOLVEMENTS)[number]['value'];

// Matches the seeded public.domains keys.
export const DOMAINS = [
  { value: 'physical', label: 'Physical' },
  { value: 'language', label: 'Language' },
  { value: 'social_emotional', label: 'Social & emotional' },
  { value: 'cognitive_creative', label: 'Cognitive & creative' },
  { value: 'independence', label: 'Independence' },
] as const;

export type DomainKey = (typeof DOMAINS)[number]['value'];

export type LogMember = { id: string; display_name: string; role: 'parent' | 'child' | 'other_caregiver' };

export type LogInput = {
  title: string;
  /** Local date, YYYY-MM-DD, in the family's timezone. */
  date: string;
  /** Local times, HH:MM (24-hour). An end before the start means past midnight. */
  starts: string;
  ends: string;
  timeType: TimeType;
  involvement: Involvement | null;
  attendees: string[];
  /** Who led it. Required when a parent led it. */
  lead: string | null;
  /** Child id -> domains that child got from it. */
  domains: Record<string, DomainKey[]>;
  isPrivate: boolean;
  notes?: string;
};

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MAX_MINUTES = 12 * 60;

function minutesOf(time: string): number {
  const [, h, m] = TIME.exec(time)!;
  return Number(h) * 60 + Number(m);
}

/** Minutes from start to end, wrapping past midnight. Assumes valid HH:MM. */
export function durationMinutes(starts: string, ends: string): number {
  const diff = minutesOf(ends) - minutesOf(starts);
  return diff > 0 ? diff : diff + 24 * 60;
}

function isRealDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [y, m, d] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * Returns a message for the parent, or null when the input can be saved.
 * `today` is the local date (YYYY-MM-DD): activities are logged after they happen.
 */
export function validateLogInput(input: LogInput, members: LogMember[], today: string): string | null {
  const title = input.title.trim();
  if (!title) return 'Give the activity a short name, like "Reading before bed".';
  if (title.length > 120) return 'Please keep the name under 120 characters.';

  if (!isRealDate(input.date)) return 'Use the date format YYYY-MM-DD, for example 2026-11-17.';
  if (input.date > today) return 'You can log activities once they have happened.';

  if (!TIME.test(input.starts) || !TIME.test(input.ends)) return 'Use 24-hour times like 18:00.';
  if (input.starts === input.ends) return 'The start and end times are the same.';
  if (durationMinutes(input.starts, input.ends) > MAX_MINUTES) {
    return 'That comes to more than 12 hours. Please check the times.';
  }

  if (!TIME_TYPES.some((t) => t.value === input.timeType)) return 'Choose what kind of time this was.';
  if (input.involvement !== null && !INVOLVEMENTS.some((i) => i.value === input.involvement)) {
    return 'Choose how a parent was involved, or leave it blank.';
  }

  const byId = new Map(members.map((m) => [m.id, m]));
  if (input.attendees.length === 0) return 'Choose who was there.';
  if (input.attendees.some((id) => !byId.has(id))) return 'Someone chosen is no longer in the family.';

  if (input.involvement === 'parent_led') {
    if (!input.lead) return 'Choose which parent led it.';
    if (byId.get(input.lead)?.role !== 'parent') return 'Choose which parent led it.';
  }
  if (input.lead !== null && !input.attendees.includes(input.lead)) {
    return 'The person who led it needs to be one of the people there.';
  }

  for (const [childId, keys] of Object.entries(input.domains)) {
    if (keys.length === 0) continue;
    if (!input.attendees.includes(childId) || byId.get(childId)?.role !== 'child') {
      return 'Development areas can only be tagged for children who were there.';
    }
    if (keys.some((k) => !DOMAINS.some((d) => d.value === k))) return 'Choose areas from the list.';
  }

  return null;
}

/** Arguments for supabase.rpc('log_activity', ...). Call after validateLogInput. */
export function toLogActivityArgs(familyId: string, input: LogInput) {
  const domains = Object.entries(input.domains)
    .filter(([childId]) => input.attendees.includes(childId))
    .flatMap(([childId, keys]) => [...new Set(keys)].map((domain) => ({ child_id: childId, domain })));
  return {
    p_family_id: familyId,
    p_title: input.title.trim(),
    p_date: input.date,
    p_starts: input.starts,
    p_ends: input.ends,
    p_time_type: input.timeType,
    p_involvement: input.involvement,
    p_attendees: [...new Set(input.attendees)],
    p_lead: input.lead,
    p_domains: domains,
    p_is_private: input.isPrivate,
    p_notes: input.notes?.trim() ? input.notes.trim() : null,
  };
}

/** Today's date (YYYY-MM-DD) in the given IANA timezone. */
export function localDate(now: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
