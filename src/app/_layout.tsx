import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';

import { Button, colors, LoadingView } from '@/components/ui';
import { AuthProvider, useAuth } from '@/lib/auth';

export default function RootLayout() {
  return (
    <AuthProvider>
      <RootNavigator />
      <StatusBar style="dark" />
    </AuthProvider>
  );
}

function RootNavigator() {
  const { session, family, loading, error, refreshFamily } = useAuth();

  if (loading) return <LoadingView />;

  // Don't fall through to onboarding when we couldn't check for a family:
  // the user may already have one, and onboarding would create a second.
  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.message}>We couldn't load your family just now.</Text>
        <Text style={styles.detail}>{error}</Text>
        <Button title="Try again" onPress={refreshFamily} />
      </View>
    );
  }

  const signedIn = session !== null;
  const hasFamily = family !== null;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="sign-up" />
      </Stack.Protected>

      <Stack.Protected guard={signedIn && !hasFamily}>
        <Stack.Screen name="onboarding" />
      </Stack.Protected>

      <Stack.Protected guard={signedIn && hasFamily}>
        <Stack.Screen name="index" />
        <Stack.Screen name="log" />
        <Stack.Screen name="invite" />
        <Stack.Screen name="week" />
        <Stack.Screen name="time-windows" />
      </Stack.Protected>
    </Stack>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', padding: 24, gap: 12 },
  message: { fontSize: 18, fontWeight: '600', color: colors.text, textAlign: 'center' },
  detail: { fontSize: 14, color: colors.muted, textAlign: 'center' },
});
