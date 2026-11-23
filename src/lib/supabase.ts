import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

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

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  auth: {
    storage: new LargeSecureStore(),
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Only refresh the session while the app is in the foreground. On mobile the
// timer-based refresh can't run reliably in the background.
AppState.addEventListener('change', (state) => {
  if (state === 'active') {
    supabase.auth.startAutoRefresh();
  } else {
    supabase.auth.stopAutoRefresh();
  }
});
