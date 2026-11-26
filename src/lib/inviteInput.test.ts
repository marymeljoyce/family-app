// Tests for co-parent invite helpers.
// Run: deno test --config supabase/functions/weekly-summary/deno.json src/lib/

import { assert, assertEquals } from "@std/assert";
import { inviteEmailError, inviteMessage, normalizeEmail } from "./inviteInput.ts";

Deno.test("emails are trimmed and lower-cased", () => {
  assertEquals(normalizeEmail("  Ben@Example.TEST "), "ben@example.test");
});

Deno.test("valid emails pass", () => {
  assertEquals(inviteEmailError("ben@example.test", "ana@example.test"), null);
  assertEquals(inviteEmailError(" Ben@Example.test ", null), null);
});

Deno.test("empty or malformed emails are rejected", () => {
  for (const bad of ["", "   ", "ben", "ben@", "ben@example", "ben @example.test", "a@b@c.test"]) {
    assert(inviteEmailError(bad, null) !== null, bad);
  }
});

Deno.test("you can't invite yourself, whatever the case", () => {
  assert(inviteEmailError("ANA@example.test ", "ana@example.test") !== null);
});

Deno.test("the shared message names the family, the inviter and the email to use", () => {
  const message = inviteMessage("The Rivera family", "Ana", " Ben@Example.test");
  assert(message.includes("Ana has invited you to join The Rivera family"));
  assert(message.includes("ben@example.test"));
  assert(message.includes("14 days"));
  assert(inviteMessage("The Rivera family", null, "ben@example.test").startsWith("You've been invited to join"));
});
