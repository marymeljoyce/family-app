// Tests for Supabase error helpers.
// Run: deno test --config supabase/functions/weekly-summary/deno.json src/lib/

import { assert, assertEquals } from "@std/assert";
import { errorMessage, isRejectedTokenError } from "./errors.ts";

Deno.test("plain Postgrest error objects keep their message", () => {
  const postgrestError = { message: "permission denied for table members", code: "42501", details: null, hint: null };
  assertEquals(errorMessage(postgrestError), "permission denied for table members");
});

Deno.test("Error instances and strings keep their message", () => {
  assertEquals(errorMessage(new TypeError("Failed to fetch")), "Failed to fetch");
  assertEquals(errorMessage("offline"), "offline");
});

Deno.test("values without a message use the fallback", () => {
  assertEquals(errorMessage(null), "Something went wrong.");
  assertEquals(errorMessage({ message: "  " }, "fallback"), "fallback");
  assertEquals(errorMessage(42, "fallback"), "fallback");
});

Deno.test("rejected-token errors are recognised", () => {
  assert(isRejectedTokenError({ code: "PGRST301", message: "JWT expired" }));
  assert(isRejectedTokenError({ code: "PGRST303", message: "JWT claims invalid" }));
  assert(isRejectedTokenError({ message: "invalid JWT: unable to parse or verify signature" }));
});

Deno.test("ordinary request failures are not rejected-token errors", () => {
  assert(!isRejectedTokenError({ code: "42501", message: "permission denied for table members" }));
  assert(!isRejectedTokenError({ message: "Invalid API key" }));
  assert(!isRejectedTokenError(new TypeError("Failed to fetch")));
  assert(!isRejectedTokenError(null));
});
