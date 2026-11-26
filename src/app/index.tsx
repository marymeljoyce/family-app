import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, colors, ErrorText, Screen, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { listChildren, type Child } from '@/lib/children';
import { formatAge } from '@/lib/dates';
import { supabase } from '@/lib/supabase';

// Placeholder home screen. Only reachable once the user has a family.
export default function Home() {
  const { family } = useAuth();
  const [children, setChildren] = useState<Child[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!family) return;
    setError(null);
    try {
      setChildren(await listChildren(family.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't load your children just now.");
    }
  }, [family]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <Screen>
      <Title>{family?.name}</Title>

      <Button title="Log an activity" onPress={() => router.push('/log')} />
      <Button title="See this week's summary" variant="secondary" onPress={() => router.push('/week')} />
      <Button title="Invite your partner" variant="secondary" onPress={() => router.push('/invite')} />

      <View style={styles.list}>
        {children?.length === 0 ? (
          <Text style={styles.empty}>No children added yet.</Text>
        ) : null}
        {children?.map((child) => (
          <View key={child.id} style={styles.childRow}>
            <Text style={styles.childName}>{child.display_name}</Text>
            <Text style={styles.childAge}>{formatAge(child.birthdate)}</Text>
          </View>
        ))}
      </View>
      <ErrorText>{error}</ErrorText>
      {error ? <Button title="Try again" variant="secondary" onPress={load} /> : null}

      <Button title="Sign out" variant="secondary" onPress={() => supabase.auth.signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  empty: { color: colors.muted, fontSize: 15 },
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
