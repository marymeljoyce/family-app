// Web version of the Supabase session storage. Metro picks this file for web
// builds, and largeSecureStore.ts for Android and iOS.
//
// Browsers have no Keychain or Keystore, so the native scheme (an AES key in
// SecureStore, ciphertext in AsyncStorage) can't be reproduced. Encrypting here
// would put the key next to the ciphertext and add nothing. So the session is
// kept in localStorage, which is what supabase-js does by default in a browser.
// The real protection on web is keeping scripts out: see the Content-Security-
// Policy header in vercel.json.
//
// Falls back to memory when localStorage isn't available (private modes that
// block it, or rendering outside a browser), so the app still works for the
// length of the visit.

const memory = new Map<string, string>();

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const probe = '__family_time_probe__';
    window.localStorage.setItem(probe, probe);
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

export class LargeSecureStore {
  async getItem(key: string): Promise<string | null> {
    const s = storage();
    return s ? s.getItem(key) : (memory.get(key) ?? null);
  }

  async setItem(key: string, value: string): Promise<void> {
    const s = storage();
    if (s) s.setItem(key, value);
    else memory.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    const s = storage();
    if (s) s.removeItem(key);
    memory.delete(key);
  }
}
