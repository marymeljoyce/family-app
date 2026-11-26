import { type LogInput, type LogMember, toLogActivityArgs } from './logInput';
import { supabase } from './supabase';

/** Saves an activity, its attendees and its domain tags in one call. Returns the event id. */
export async function logActivity(familyId: string, input: LogInput): Promise<string> {
  const { data, error } = await supabase.rpc('log_activity', toLogActivityArgs(familyId, input));
  if (error) throw new Error(error.message);
  return data as string;
}

export async function familyMembers(familyId: string): Promise<LogMember[]> {
  const { data, error } = await supabase
    .from('members')
    .select('id, display_name, role')
    .eq('family_id', familyId)
    .order('role', { ascending: false }) // parents first
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as LogMember[];
}

export async function familyTimezone(familyId: string): Promise<string> {
  const { data, error } = await supabase.from('families').select('timezone').eq('id', familyId).single();
  if (error) throw error;
  return (data?.timezone as string) || 'UTC';
}
