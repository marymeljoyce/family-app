import { normalizeEmail } from './inviteInput';
import { supabase } from './supabase';

export type FamilyInvite = { id: string; email: string; expires_at: string; created_at: string };
export type MyInvite = { invite_id: string; family_name: string; invited_by_name: string | null; expires_at: string };

/** Creates an invite, or renews the open one for the same email. Returns its id. */
export async function createInvite(familyId: string, email: string): Promise<string> {
  const { data, error } = await supabase.rpc('create_family_invite', {
    p_family_id: familyId,
    p_email: normalizeEmail(email),
  });
  if (error) throw new Error(error.message);
  return data as string;
}

/** Open, unexpired invites the family has sent. */
export async function listInvites(familyId: string): Promise<FamilyInvite[]> {
  const { data, error } = await supabase
    .from('family_invites')
    .select('id, email, expires_at, created_at')
    .eq('family_id', familyId)
    .is('accepted_at', null)
    .is('declined_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as FamilyInvite[];
}

export async function cancelInvite(id: string): Promise<void> {
  const { error } = await supabase.from('family_invites').delete().eq('id', id);
  if (error) throw error;
}

/** Invites waiting for the signed-in user's confirmed email. */
export async function myInvites(): Promise<MyInvite[]> {
  const { data, error } = await supabase.rpc('my_family_invites');
  if (error) throw error;
  return (data ?? []) as MyInvite[];
}

export async function acceptInvite(inviteId: string, displayName: string): Promise<string> {
  const { data, error } = await supabase.rpc('accept_family_invite', {
    p_invite_id: inviteId,
    p_display_name: displayName.trim(),
  });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function declineInvite(inviteId: string): Promise<void> {
  const { error } = await supabase.rpc('decline_family_invite', { p_invite_id: inviteId });
  if (error) throw new Error(error.message);
}
