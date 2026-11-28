import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { LargeSecureStore } from './largeSecureStore';

// EXPO_PUBLIC_* values are compiled into the app bundle and are visible to
// anyone who has the app. Only the publishable (anon) key belongs here; it is
// safe because RLS guards the data. Never put the service-role key in app code.
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabasePublishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabasePublishableKey) {
  throw new Error(
    'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY. ' +
      'Copy .env.example to .env, fill in your project values, and restart Expo.',
  );
}

const isWeb = Platform.OS === 'web';

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  auth: {
    // Encrypted SecureStore + AsyncStorage on Android and iOS; localStorage on
    // web (largeSecureStore.web.ts). Either way the session survives restarts.
    storage: new LargeSecureStore(),
    autoRefreshToken: true,
    persistSession: true,
    // On web, an email confirmation link opens the app with the session in the
    // URL; let supabase-js pick it up. Native apps don't receive links that way.
    detectSessionInUrl: isWeb,
  },
});

// On Android and iOS, only refresh the session while the app is in the
// foreground: the timer can't run reliably in the background. In a browser,
// supabase-js manages this itself using the page's visibility.
if (!isWeb) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });
}
