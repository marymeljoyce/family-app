// Pure helpers for co-parent invites. No React Native imports, so Deno can
// test them (src/lib/inviteInput.test.ts).

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** A message for the parent, or null when the email can be invited. Mirrors the database check. */
export function inviteEmailError(email: string, myEmail: string | null): string | null {
  const value = normalizeEmail(email);
  if (!value) return "Enter your partner's email address.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return "That doesn't look like an email address.";
  if (myEmail && value === normalizeEmail(myEmail)) return "That's your own email. Enter your partner's.";
  return null;
}

/** The message shared through the phone's share sheet. */
export function inviteMessage(familyName: string, inviterName: string | null, email: string): string {
  const who = inviterName ? `${inviterName} has` : "You've been";
  const verb = inviterName ? 'invited you' : 'invited';
  return (
    `${who} ${verb} to join ${familyName} on Family Time.\n\n` +
    `Install the app and sign up or sign in with ${normalizeEmail(email)}. ` +
    `Once your email is confirmed, the invite will be waiting for you. It expires in 14 days.`
  );
}
