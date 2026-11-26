import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, colors, ErrorText, Field, LoadingView, Screen, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { addChild, type Child } from '@/lib/children';
import { birthdateError, formatAge } from '@/lib/dates';
import { createFamily } from '@/lib/families';
import { acceptInvite, declineInvite, type MyInvite, myInvites } from '@/lib/invites';
import { supabase } from '@/lib/supabase';

// Onboarding. If a partner has invited this email, offer to join their family
// first. Otherwise two steps in one screen: create a family, then add children.
// Once createFamily succeeds the user "has a family", and the root layout would
// swap this screen for home. So the family id is kept here locally, and the
// layout is only told (refreshFamily) when the parent taps Done.
export default function Onboarding() {
  const [family, setFamily] = useState<{ id: string; name: string } | null>(null);
  const [invites, setInvites] = useState<MyInvite[] | null>(null);

  useEffect(() => {
    // If the lookup fails, fall through to creating a family rather than blocking.
    myInvites().then(setInvites, () => setInvites([]));
  }, []);

  if (invites === null) return <LoadingView />;
  if (!family && invites.length > 0) {
    return <JoinFamilyStep invite={invites[0]} onDismissed={() => setInvites(invites.slice(1))} />;
  }
  return family ? (
    <AddChildrenStep familyId={family.id} familyName={family.name} />
  ) : (
    <CreateFamilyStep onCreated={setFamily} />
  );
}

function JoinFamilyStep({ invite, onDismissed }: { invite: MyInvite; onDismissed: () => void }) {
  const { refreshFamily } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [declining, setDeclining] = useState(false);

  async function handleJoin() {
    if (!displayName.trim()) {
      setError('Please add your name.');
      return;
    }
    setError(null);
    setJoining(true);
    try {
      await acceptInvite(invite.invite_id, displayName);
      await refreshFamily(); // root layout now shows home
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      setJoining(false);
    }
  }

  async function handleDecline() {
    setDeclining(true);
    try {
      await declineInvite(invite.invite_id);
      onDismissed();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      setDeclining(false);
    }
  }

  const who = invite.invited_by_name ? `${invite.invited_by_name} invited you` : "You've been invited";
  return (
    <Screen>
      <Title subtitle={`${who} to join ${invite.family_name} as a parent. You'll share the same activities, children and weekly summary.`}>
        Join {invite.family_name}
      </Title>
      <Field
        label="Your name"
        hint="How you'll appear to your family."
        value={displayName}
        onChangeText={setDisplayName}
        placeholder="Ben"
        autoCapitalize="words"
        autoComplete="given-name"
        onSubmitEditing={handleJoin}
      />
      <ErrorText>{error}</ErrorText>
      <Button title={`Join ${invite.family_name}`} onPress={handleJoin} loading={joining} disabled={declining} />
      <Button title="Decline and set up my own family" variant="secondary" onPress={handleDecline} loading={declining} disabled={joining} />
    </Screen>
  );
}

function CreateFamilyStep({
  onCreated,
}: {
  onCreated: (family: { id: string; name: string }) => void;
}) {
  const [familyName, setFamilyName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleCreate() {
    if (!familyName.trim() || !displayName.trim()) {
      setError('Please fill in both fields.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const id = await createFamily({ name: familyName, parentDisplayName: displayName });
      onCreated({ id, name: familyName.trim() });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      setSubmitting(false);
    }
  }

  return (
    <Screen>
      <Title subtitle="Start by setting up your family. You can invite a co-parent later. If your partner has already invited you, sign in with the email they used.">
        Your family
      </Title>
      <Field
        label="Family name"
        value={familyName}
        onChangeText={setFamilyName}
        placeholder="The Rivera family"
        autoCapitalize="words"
      />
      <Field
        label="Your name"
        hint="How you'll appear to your family."
        value={displayName}
        onChangeText={setDisplayName}
        placeholder="Sam"
        autoCapitalize="words"
        autoComplete="given-name"
        onSubmitEditing={handleCreate}
      />
      <ErrorText>{error}</ErrorText>
      <Button title="Continue" onPress={handleCreate} loading={submitting} />
      <Button
        title="Sign out"
        variant="secondary"
        onPress={() => supabase.auth.signOut()}
        disabled={submitting}
      />
    </Screen>
  );
}

function AddChildrenStep({ familyId, familyName }: { familyId: string; familyName: string }) {
  const { refreshFamily } = useAuth();
  const [children, setChildren] = useState<Child[]>([]);
  const [name, setName] = useState('');
  const [birthdate, setBirthdate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [finishing, setFinishing] = useState(false);

  async function handleAdd() {
    if (!name.trim()) {
      setError("Please enter your child's name.");
      return;
    }
    const dateProblem = birthdateError(birthdate);
    if (dateProblem) {
      setError(dateProblem);
      return;
    }
    setError(null);
    setAdding(true);
    try {
      const child = await addChild(familyId, { name, birthdate });
      setChildren((prev) => [...prev, child]);
      setName('');
      setBirthdate('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setAdding(false);
    }
  }

  async function handleDone() {
    setFinishing(true);
    await refreshFamily(); // root layout now shows home
  }

  return (
    <Screen>
      <Title subtitle={`Add the children in ${familyName}. You can add more later.`}>
        Your children
      </Title>

      {children.length > 0 ? (
        <View style={styles.list}>
          {children.map((child) => (
            <View key={child.id} style={styles.childRow}>
              <Text style={styles.childName}>{child.display_name}</Text>
              <Text style={styles.childAge}>{formatAge(child.birthdate)}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <Field
        label="Child's name"
        value={name}
        onChangeText={setName}
        placeholder="Maya"
        autoCapitalize="words"
      />
      <Field
        label="Birthdate"
        hint="YYYY-MM-DD"
        value={birthdate}
        onChangeText={setBirthdate}
        placeholder="2021-04-15"
        keyboardType="numbers-and-punctuation"
        autoCorrect={false}
        maxLength={10}
        onSubmitEditing={handleAdd}
      />
      <ErrorText>{error}</ErrorText>
      <Button
        title={children.length ? 'Add another child' : 'Add child'}
        variant={children.length ? 'secondary' : 'primary'}
        onPress={handleAdd}
        loading={adding}
        disabled={finishing}
      />
      <Button
        title={children.length ? 'Done' : 'Skip for now'}
        variant={children.length ? 'primary' : 'secondary'}
        onPress={handleDone}
        loading={finishing}
        disabled={adding}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  childRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: 14,
  },
  childName: { fontSize: 16, fontWeight: '600', color: colors.text },
  childAge: { fontSize: 15, color: colors.muted },
});
