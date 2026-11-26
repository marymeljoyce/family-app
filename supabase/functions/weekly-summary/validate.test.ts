// Acceptance tests for the response validator (docs/spec.md sections 6 and 13).
// Run: deno test --config supabase/functions/weekly-summary/deno.json supabase/functions/weekly-summary/
//
// Contract under test:
//   validateOutput(stats, output) ->
//     { ok: true, value } | { ok: false, reason: ReasonCode }
// Checks run in the order given in spec section 6; the first failure is the reason.

import { assertEquals } from "@std/assert";
import { validateOutput } from "./validate.ts";
import {
  clone,
  statsA,
  statsSingleChild,
  validOutputA,
  validOutputSingleChild,
} from "./test_fixtures.ts";

function reasonFor(stats: unknown, output: unknown): string {
  // deno-lint-ignore no-explicit-any
  const result = validateOutput(stats as any, output) as any;
  return result.ok ? "ok" : result.reason;
}

// --- Baseline -------------------------------------------------------------

Deno.test("accepts a response that follows every rule", () => {
  assertEquals(reasonFor(statsA, validOutputA), "ok");
});

// --- Schema ---------------------------------------------------------------

Deno.test("rejects a response that is not an object", () => {
  assertEquals(reasonFor(statsA, null), "schema_invalid");
});

Deno.test("rejects a response with no summary", () => {
  const output: Record<string, unknown> = clone(validOutputA);
  delete output.summary;
  assertEquals(reasonFor(statsA, output), "schema_invalid");
});

// --- AC6: count, and AC single-child: no padding --------------------------

Deno.test("AC6: zero candidates means zero opportunities", () => {
  const stats = { ...clone(statsA), candidates: [], slots: [] };
  assertEquals(reasonFor(stats, { summary: "A quiet week.", opportunities: [] }), "ok");
});

Deno.test("AC6: rejects an opportunity when there are no candidates", () => {
  const stats = { ...clone(statsA), candidates: [], slots: [] };
  assertEquals(reasonFor(stats, validOutputA), "count_wrong");
});

Deno.test("AC6: with 2 or more candidates, 1 opportunity is too few", () => {
  const output = clone(validOutputA);
  output.opportunities = output.opportunities.slice(0, 1);
  assertEquals(reasonFor(statsA, output), "count_wrong");
});

Deno.test("AC6: more than 3 opportunities is too many", () => {
  const output = clone(validOutputA);
  output.opportunities.push({
    candidate_ids: ["K4"],
    kind: "load_imbalance",
    severity: "medium",
    member_refs: ["P1", "P2"],
    title: "Sharing the lead",
    description: "{fact:F30} of parent-led time was led by {member:P1}.",
    suggested_activity: "Swap who leads the bedtime story on a few nights.",
    // deno-lint-ignore no-explicit-any
    suggested_slot_id: null as any,
  });
  assertEquals(reasonFor(statsA, output), "count_wrong");
});

Deno.test("single child: one candidate gives exactly one opportunity", () => {
  assertEquals(reasonFor(statsSingleChild, validOutputSingleChild), "ok");
});

Deno.test("single child: no padding, one candidate can't become two cards", () => {
  const output = clone(validOutputSingleChild);
  output.opportunities.push(clone(output.opportunities[0]));
  assertEquals(reasonFor(statsSingleChild, output), "count_wrong");
});

Deno.test("single child: one candidate can't become zero cards", () => {
  const output = { ...clone(validOutputSingleChild), opportunities: [] };
  assertEquals(reasonFor(statsSingleChild, output), "count_wrong");
});

// --- Candidates -----------------------------------------------------------

Deno.test("rejects an unknown candidate id", () => {
  const output = clone(validOutputA);
  output.opportunities[2].candidate_ids = ["K9"];
  assertEquals(reasonFor(statsA, output), "candidate_unknown");
});

Deno.test("rejects the same candidate in two opportunities", () => {
  const output = clone(validOutputA);
  output.opportunities[2] = clone(output.opportunities[0]);
  assertEquals(reasonFor(statsA, output), "candidate_duplicate");
});

// --- AC5: pinned candidates -----------------------------------------------

Deno.test("AC5: rejects a response that leaves out a pinned candidate", () => {
  const output = clone(validOutputA);
  output.opportunities[1] = {
    candidate_ids: ["K4"],
    kind: "load_imbalance",
    severity: "medium",
    member_refs: ["P1", "P2"],
    title: "Sharing the lead",
    description: "{fact:F30} of parent-led time was led by {member:P1}.",
    suggested_activity: "Swap who leads the bedtime story on a few nights.",
    // deno-lint-ignore no-explicit-any
    suggested_slot_id: null as any,
  };
  assertEquals(reasonFor(statsA, output), "pinned_missing");
});

Deno.test("AC5: candidates of the same kind may be grouped into one opportunity", () => {
  const stats = clone(statsA);
  stats.facts.find((f) => f.id === "F3")!.value = 0;
  stats.candidates.push({
    id: "K5",
    kind: "one_on_one_zero",
    severity: "high",
    pinned: true,
    members: ["C1"],
    fact_ids: ["F3"],
    suggested_parent: "P1",
    slot_options: ["S4"],
  });
  const output = clone(validOutputA);
  output.opportunities[0] = {
    ...output.opportunities[0],
    candidate_ids: ["K1", "K5"],
    member_refs: ["C1", "C2"],
    title: "One-on-one time for {member:C1} and {member:C2}",
    description: "{member:C1} had {fact:F3} and {member:C2} had {fact:F4} of one-on-one time this week.",
  };
  assertEquals(reasonFor(stats, output), "ok");

  output.opportunities[0].member_refs = ["C2"];
  assertEquals(reasonFor(stats, output), "candidate_mismatch");
});

// --- Consistency with candidates -------------------------------------------

Deno.test("rejects a severity the candidate doesn't have", () => {
  const output = clone(validOutputA);
  output.opportunities[0].severity = "low";
  assertEquals(reasonFor(statsA, output), "candidate_mismatch");
});

Deno.test("rejects a kind the candidate doesn't have", () => {
  const output = clone(validOutputA);
  output.opportunities[2].kind = "domain_zero";
  assertEquals(reasonFor(statsA, output), "candidate_mismatch");
});

// --- Slots ----------------------------------------------------------------

Deno.test("rejects a slot that isn't one of the candidate's options", () => {
  const output = clone(validOutputA);
  output.opportunities[1].suggested_slot_id = "S1"; // K2 only has S2
  assertEquals(reasonFor(statsA, output), "slot_invalid");
});

Deno.test("accepts no slot", () => {
  const output = clone(validOutputA);
  // deno-lint-ignore no-explicit-any
  output.opportunities[1].suggested_slot_id = null as any;
  assertEquals(reasonFor(statsA, output), "ok");
});

// --- Tokens and AC4: fact scope --------------------------------------------

Deno.test("rejects a fact token that doesn't exist", () => {
  const output = clone(validOutputA);
  output.opportunities[0].description = "{member:C2} had {fact:F99} of one-on-one time.";
  assertEquals(reasonFor(statsA, output), "bad_token");
});

Deno.test("rejects a member ref that doesn't exist", () => {
  const output = clone(validOutputA);
  output.opportunities[0].title = "One-on-one time for {member:C9}";
  assertEquals(reasonFor(statsA, output), "bad_token");
});

Deno.test("rejects a badly formed token", () => {
  const output = clone(validOutputA);
  output.opportunities[0].title = "One-on-one time for {name:C2}";
  assertEquals(reasonFor(statsA, output), "bad_token");
});

Deno.test("AC4: rejects a fact outside the opportunity's candidates", () => {
  const output = clone(validOutputA);
  // F3 belongs to K1, not K2.
  output.opportunities[1].description = "{member:P1} had {fact:F21} of personal time, and {fact:F3} went to one-on-one.";
  assertEquals(reasonFor(statsA, output), "fact_out_of_scope");
});

Deno.test("AC4: the summary may use any fact", () => {
  const output = clone(validOutputA);
  output.summary = "This week {fact:F30} of parent-led time was led by {member:P1}.";
  assertEquals(reasonFor(statsA, output), "ok");
});

// --- AC3: no numbers outside tokens -----------------------------------------

Deno.test("AC3: rejects a digit in a description", () => {
  const output = clone(validOutputA);
  output.opportunities[0].description = "{member:C2} had 4 sessions this week.";
  assertEquals(reasonFor(statsA, output), "number_in_text");
});

Deno.test("AC3: rejects a digit in the summary", () => {
  const output = clone(validOutputA);
  output.summary = "You logged 17 activities this week.";
  assertEquals(reasonFor(statsA, output), "number_in_text");
});

Deno.test("AC3: rejects number words", () => {
  for (const phrase of ["over the previous four weeks", "twice this week", "half as much", "a couple of times", "zero time"]) {
    const output = clone(validOutputA);
    output.opportunities[2].description = `Language activities for {member:C2} came to {fact:F9}, ${phrase}.`;
    assertEquals(reasonFor(statsA, output), "number_in_text", phrase);
  }
});

Deno.test("AC3: rejects a digit in a suggested activity", () => {
  const output = clone(validOutputA);
  output.opportunities[0].suggested_activity = "Read 3 books together.";
  assertEquals(reasonFor(statsA, output), "number_in_text");
});

Deno.test("AC3: allows 'one-on-one' and 'couple time'", () => {
  const output = clone(validOutputA);
  output.opportunities[1].suggested_activity = "Some one-on-one quiet, or couple time once the kids are asleep.";
  // "once" is a number word: this must fail...
  assertEquals(reasonFor(statsA, output), "number_in_text");
  // ...but without it, "one-on-one" and "couple time" pass.
  output.opportunities[1].suggested_activity = "Some one-on-one quiet, or couple time after the kids are asleep.";
  assertEquals(reasonFor(statsA, output), "ok");
});

// --- AC17: tone -------------------------------------------------------------

Deno.test("AC17: rejects judging words", () => {
  for (const phrase of ["{member:C2} was neglected this week.", "You should have spent more time.", "{member:C2} is falling behind.", "You must do better."]) {
    const output = clone(validOutputA);
    output.opportunities[0].description = phrase;
    assertEquals(reasonFor(statsA, output), "tone_word", phrase);
  }
});

// --- Length -----------------------------------------------------------------

Deno.test("rejects a summary far over the length limit", () => {
  const output = clone(validOutputA);
  output.summary = Array(100).fill("lovely").join(" ") + ".";
  assertEquals(reasonFor(statsA, output), "too_long");
});
