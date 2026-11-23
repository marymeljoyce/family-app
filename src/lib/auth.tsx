import type { Session } from '@supabase/supabase-js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { supabase } from './supabase';

export type Family = { id: string; name: string };

type FamilyState =
  | { status: 'idle' }
  | { status: 'loading'; userId: string }
  | { status: 'ready'; userId: string; family: Family | null }
  | { status: 'error'; userId: string; message: string };

type AuthContextValue = {
  session: Session | null;
  /** The signed-in user's family, or null if they haven't created one yet. */
  family: Family | null;
  /** True until we know both the session and (if signed in) the family. */
  loading: boolean;
  /** Set when the family lookup failed (e.g. offline). */
  error: string | null;
  /** Re-fetch the family, e.g. after onboarding finishes. */
  refreshFamily: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function fetchFamily(userId: string): Promise<Family | null> {
  const { data, error } = await supabase
    .from('members')
    .select('families ( id, name )')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const family = (data as { families: Family | null } | null)?.families;
  return family ?? null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [familyState, setFamilyState] = useState<FamilyState>({ status: 'idle' });

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setSessionLoaded(true);
    });
    // Don't call other Supabase methods inside this callback: supabase-js can
    // deadlock. The family lookup runs in a separate effect below instead.
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;

  const loadFamily = useCallback(async (uid: string) => {
    setFamilyState({ status: 'loading', userId: uid });
    try {
      const family = await fetchFamily(uid);
      setFamilyState({ status: 'ready', userId: uid, family });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Something went wrong.';
      setFamilyState({ status: 'error', userId: uid, message });
    }
  }, []);

  useEffect(() => {
    if (userId) {
      loadFamily(userId);
    } else {
      setFamilyState({ status: 'idle' });
    }
  }, [userId, loadFamily]);

  const refreshFamily = useCallback(async () => {
    if (userId) await loadFamily(userId);
  }, [userId, loadFamily]);

  const value = useMemo<AuthContextValue>(() => {
    // Family info only counts if it belongs to the current user. This avoids
    // briefly showing the wrong screen while switching accounts.
    const current = 'userId' in familyState && familyState.userId === userId;
    const familyKnown = current && familyState.status === 'ready';
    return {
      session,
      family: familyKnown ? familyState.family : null,
      loading:
        !sessionLoaded ||
        (userId !== null && !(current && (familyKnown || familyState.status === 'error'))),
      error: current && familyState.status === 'error' ? familyState.message : null,
      refreshFamily,
    };
  }, [session, sessionLoaded, userId, familyState, refreshFamily]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}
