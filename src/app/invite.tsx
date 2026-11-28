import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { Button, colors, ErrorText, Field, Notice, Screen, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { inviteEmailError, inviteMessage } from '@/lib/inviteInput';
import { cancelInvite, createInvite, type FamilyInvite, listInvites } from '@/lib/invites';
import { supabase } from '@/lib/supabase';

// Invite a partner to join the family as a parent. The invite is tied to their
// email; the app shares the message through the phone's share sheet rather than
// sending email itself.
export default function Invite() {
  const { family, session } = useAuth();
  const [email, setEmail] = useState('');
  const [invites, setInvites] = useState<FamilyInvite[]>([]);
  const [myName, setMyName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!family) return;
    try {
      setInvites(await listInvites(family.id));
      const { data } = await supabase
        .from('members')
        .select('display_name')
        .eq('family_id', family.id)
        .eq('user_id', session?.user.id ?? '')
        .maybeSingle();
      setMyName(data?.display_name ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't load your invites just now.");
    }
  }, [family, session]);

  useEffect(() => {
    load();
  }, [load]);

  async function share(to: string) {
    if (!family) return;
    const message = inviteMessage(family.name, myName, to);
    try {
      await Share.share({ message });
      return;
    } catch {
      // Dismissed, or no share sheet. On native the invite still exists and can
      // be shared again; on web (most desktop browsers have no share sheet)
      // fall back to the clipboard, then to showing the message.
    }
    if (Platform.OS !== 'web') return;
    try {
      await navigator.clipboard.writeText(message);
      setNotice('Copied the invite message. Paste it into a message or email to your partner.');
    } catch {
      setNotice(`Copy this message and send it to your partner:\n\n${message}`);
    }
  }

  async function send() {
    if (!family) return;
    const problem = inviteEmailError(email, session?.user.email ?? null);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setNotice(null);
    setSending(true);
    try {
      await createInvite(family.id, email);
      const to = email;
      setEmail('');
      await load();
      setNotice(`Invite ready for ${to.trim().toLowerCase()}. Share the message so they know to sign in with that email.`);
      await share(to);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't create the invite just now.");
    } finally {
      setSending(false);
    }
  }

  async function cancel(id: string) {
    try {
      await cancelInvite(id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't cancel that invite.");
    }
  }

  return (
    <Screen>
      <Title subtitle="They'll join as a parent, with the same access as you: activities, children's profiles and the weekly summary.">
        Invite your partner
      </Title>

      <Field
        label="Their email"
        hint="They need to sign in with this exact email to accept."
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        onSubmitEditing={send}
      />
      <ErrorText>{error}</ErrorText>
      {notice ? <Notice>{notice}</Notice> : null}
      <Button title="Create invite and share" onPress={send} loading={sending} />

      {invites.length > 0 ? <Text style={styles.heading}>Waiting to be accepted</Text> : null}
      {invites.map((invite) => (
        <View key={invite.id} style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.email}>{invite.email}</Text>
            <Text style={styles.expires}>Expires {new Date(invite.expires_at).toLocaleDateString()}</Text>
          </View>
          <Pressable onPress={() => share(invite.email)} accessibilityRole="button" accessibilityLabel={`Share the invite for ${invite.email} again`}>
            <Text style={styles.action}>Share</Text>
          </Pressable>
          <Pressable onPress={() => cancel(invite.id)} accessibilityRole="button" accessibilityLabel={`Cancel the invite for ${invite.email}`}>
            <Text style={styles.cancel}>Cancel</Text>
          </Pressable>
        </View>
      ))}

      <Button title="Done" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 16, fontWeight: '600', color: colors.text, marginTop: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: 14,
  },
  rowText: { flex: 1, gap: 2 },
  email: { fontSize: 15, color: colors.text },
  expires: { fontSize: 13, color: colors.muted },
  action: { fontSize: 14, color: colors.primary, fontWeight: '600' },
  cancel: { fontSize: 14, color: colors.error },
});
