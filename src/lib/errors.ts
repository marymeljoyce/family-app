// Helpers for errors from supabase-js.
//
// Postgrest (database) errors come back as plain objects ({ message, code,
// details, hint }), not Error instances, so `e instanceof Error` misses them.
// Kept free of React Native imports so Deno can test it.

/** A readable message for any thrown value, including plain Supabase error objects. */
export function errorMessage(e: unknown, fallback = 'Something went wrong.'): string {
  if (typeof e === 'string' && e.trim()) return e;
  if (e && typeof e === 'object' && 'message' in e) {
    const message = (e as { message: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}

/**
 * True when a database request failed because the access token itself was
 * rejected (expired, malformed, or signed for a user that no longer exists).
 * That means the stored session is unusable, not that the request had a
 * problem, so the caller should check the session rather than show an error.
 */
export function isRejectedTokenError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const { code, message } = e as { code?: unknown; message?: unknown };
  // PGRST301: JWT invalid or expired. PGRST302: anonymous access disabled
  // without a token. PGRST303: JWT claims invalid.
  if (code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303') return true;
  return typeof message === 'string' && /\bjwt\b/i.test(message);
}
