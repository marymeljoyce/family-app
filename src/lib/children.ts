import { supabase } from './supabase';

export type Child = { id: string; display_name: string; birthdate: string };

/**
 * Adds a child profile to a family. Children have no accounts; the profile is
 * managed by the parents (RLS only lets parents add members).
 */
export async function addChild(
  familyId: string,
  input: { name: string; birthdate: string },
): Promise<Child> {
  const { data, error } = await supabase
    .from('members')
    .insert({
      family_id: familyId,
      display_name: input.name.trim(),
      role: 'child',
      birthdate: input.birthdate.trim(),
    })
    .select('id, display_name, birthdate')
    .single();
  if (error) throw error;
  return data as Child;
}

export async function listChildren(familyId: string): Promise<Child[]> {
  const { data, error } = await supabase
    .from('members')
    .select('id, display_name, birthdate')
    .eq('family_id', familyId)
    .eq('role', 'child')
    .order('birthdate', { ascending: true });
  if (error) throw error;
  return (data ?? []) as Child[];
}
