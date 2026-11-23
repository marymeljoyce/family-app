import { supabase } from './supabase';

export type CreateFamilyInput = {
  /** Family name, e.g. "The Rivera family". */
  name: string;
  /** How the signed-in parent appears to the family, e.g. "Sam". */
  parentDisplayName: string;
  /** IANA timezone. Defaults to the device's timezone. */
  timezone?: string;
};

function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Creates a new family and adds the signed-in user as its first parent.
 *
 * Families can't be inserted directly: RLS only lets existing members touch a
 * family, so this goes through the create_family() database function, which
 * creates both rows together. Requires a signed-in user.
 *
 * Returns the new family's id.
 */
export async function createFamily(input: CreateFamilyInput): Promise<string> {
  const name = input.name.trim();
  const parentDisplayName = input.parentDisplayName.trim();
  if (!name || !parentDisplayName) {
    throw new Error('Family name and your display name are both required.');
  }

  const { data, error } = await supabase.rpc('create_family', {
    family_name: name,
    parent_display_name: parentDisplayName,
    family_timezone: input.timezone ?? deviceTimezone(),
  });
  if (error) throw error;
  return data as string;
}
