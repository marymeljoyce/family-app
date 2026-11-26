// Acceptance tests for token rendering (docs/spec.md section 4.2, AC1 and AC3).
// The renderer lives in the app (src/lib/renderTokens.ts) and must stay free of
// React Native imports so it can be tested here.
// Run: deno test --config supabase/functions/weekly-summary/deno.json supabase/functions/weekly-summary/
//
// Contract under test:
//   formatFact({ value, unit }) -> string
//   renderText(text, { names, facts }) -> string   (throws on an unknown token)

import { assertEquals, assertThrows } from "@std/assert";
import { formatFact, renderText } from "../../../src/lib/renderTokens.ts";
import { NAMES, statsA, validOutputA } from "./test_fixtures.ts";

const ctx = { names: NAMES, facts: statsA.facts };

Deno.test("formats minutes", () => {
  assertEquals(formatFact({ value: 0, unit: "minutes" }), "0 min");
  assertEquals(formatFact({ value: 45, unit: "minutes" }), "45 min");
  assertEquals(formatFact({ value: 60, unit: "minutes" }), "1 hr");
  assertEquals(formatFact({ value: 75, unit: "minutes" }), "1 hr 15 min");
  assertEquals(formatFact({ value: 135, unit: "minutes" }), "2 hr 15 min");
});

Deno.test("formats other units", () => {
  assertEquals(formatFact({ value: 17, unit: "events" }), "17 activities");
  assertEquals(formatFact({ value: 1, unit: "events" }), "1 activity");
  assertEquals(formatFact({ value: 6, unit: "days" }), "6 days");
  assertEquals(formatFact({ value: 1, unit: "days" }), "1 day");
  assertEquals(formatFact({ value: 2, unit: "sessions" }), "2 sessions");
  assertEquals(formatFact({ value: 1, unit: "sessions" }), "1 session");
  assertEquals(formatFact({ value: 82, unit: "percent" }), "82%");
});

Deno.test("AC1: the rendered card names the child with no one-on-one time", () => {
  const card = validOutputA.opportunities[0];
  assertEquals(renderText(card.title, ctx), "One-on-one time for Mia");
  assertEquals(
    renderText(card.description, ctx),
    "Mia had 0 min of one-on-one time this week, compared with 1 hr 15 min for Leo.",
  );
});

Deno.test("AC3: every rendered number is exactly the fact's value", () => {
  for (const fact of statsA.facts) {
    assertEquals(renderText(`{fact:${fact.id}}`, ctx), formatFact(fact));
  }
  assertEquals(renderText(validOutputA.summary, ctx).startsWith("A full week, with 17 activities logged across 6 days."), true);
});

Deno.test("text without tokens is unchanged", () => {
  assertEquals(renderText("Naming things together on a walk.", ctx), "Naming things together on a walk.");
});

Deno.test("an unknown token throws instead of showing raw braces", () => {
  assertThrows(() => renderText("{member:C9}", ctx));
  assertThrows(() => renderText("{fact:F99}", ctx));
});
