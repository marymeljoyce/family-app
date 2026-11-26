// Tests for the activity logging form logic.
// Run: deno test --config supabase/functions/weekly-summary/deno.json src/lib/

import { assertEquals } from "@std/assert";
import {
  durationMinutes,
  localDate,
  type LogInput,
  type LogMember,
  toLogActivityArgs,
  validateLogInput,
} from "./logInput.ts";

const ANA = "a1";
const BEN = "a2";
const LEO = "c1";
const MIA = "c2";

const members: LogMember[] = [
  { id: ANA, display_name: "Ana", role: "parent" },
  { id: BEN, display_name: "Ben", role: "parent" },
  { id: LEO, display_name: "Leo", role: "child" },
  { id: MIA, display_name: "Mia", role: "child" },
];

const TODAY = "2026-11-26";

function input(overrides: Partial<LogInput> = {}): LogInput {
  return {
    title: "Reading together",
    date: "2026-11-25",
    starts: "18:00",
    ends: "19:15",
    timeType: "one_on_one",
    involvement: "parent_led",
    attendees: [ANA, LEO],
    lead: ANA,
    domains: { [LEO]: ["language"] },
    isPrivate: false,
    ...overrides,
  };
}

const check = (overrides: Partial<LogInput>) => validateLogInput(input(overrides), members, TODAY);

Deno.test("a complete log is valid", () => {
  assertEquals(check({}), null);
});

Deno.test("title is required and kept short", () => {
  assertEquals(typeof check({ title: "   " }), "string");
  assertEquals(typeof check({ title: "x".repeat(121) }), "string");
});

Deno.test("dates must be real and not in the future", () => {
  assertEquals(typeof check({ date: "2026-02-30" }), "string");
  assertEquals(typeof check({ date: "26-11-2026" }), "string");
  assertEquals(typeof check({ date: "2026-11-27" }), "string");
  assertEquals(check({ date: TODAY }), null);
});

Deno.test("times must be 24-hour and different", () => {
  assertEquals(typeof check({ starts: "6pm" }), "string");
  assertEquals(typeof check({ ends: "24:00" }), "string");
  assertEquals(typeof check({ ends: "18:00" }), "string");
});

Deno.test("an end before the start runs past midnight", () => {
  assertEquals(durationMinutes("23:30", "00:30"), 60);
  assertEquals(durationMinutes("18:00", "19:15"), 75);
  assertEquals(check({ starts: "23:30", ends: "00:30" }), null);
});

Deno.test("more than 12 hours is rejected", () => {
  assertEquals(typeof check({ starts: "06:00", ends: "19:00" }), "string");
});

Deno.test("someone must be there, and only family members", () => {
  assertEquals(typeof check({ attendees: [], lead: null, involvement: null, domains: {} }), "string");
  assertEquals(typeof check({ attendees: [ANA, "stranger"] }), "string");
});

Deno.test("a parent-led activity needs a parent lead who was there", () => {
  assertEquals(typeof check({ lead: null }), "string");
  assertEquals(typeof check({ lead: LEO }), "string");
  assertEquals(typeof check({ lead: BEN }), "string"); // Ben wasn't there
  assertEquals(check({ involvement: null, lead: null }), null);
  assertEquals(check({ involvement: "independent", lead: null }), null);
});

Deno.test("domain tags are only for children who were there", () => {
  assertEquals(typeof check({ domains: { [MIA]: ["physical"] } }), "string");
  assertEquals(typeof check({ domains: { [ANA]: ["physical"] } }), "string");
  // deno-lint-ignore no-explicit-any
  assertEquals(typeof check({ domains: { [LEO]: ["juggling" as any] } }), "string");
  assertEquals(check({ domains: { [MIA]: [] } }), null); // an empty list is ignored
});

Deno.test("rpc arguments: trimmed, de-duplicated, tags only for attendees", () => {
  const args = toLogActivityArgs("fam", input({
    title: "  Reading together ",
    attendees: [ANA, LEO, LEO],
    domains: { [LEO]: ["language", "language", "cognitive_creative"], [MIA]: ["physical"] },
    notes: "  ",
  }));
  assertEquals(args.p_title, "Reading together");
  assertEquals(args.p_attendees, [ANA, LEO]);
  assertEquals(args.p_domains, [
    { child_id: LEO, domain: "language" },
    { child_id: LEO, domain: "cognitive_creative" },
  ]);
  assertEquals(args.p_notes, null);
  assertEquals(args.p_family_id, "fam");
});

Deno.test("local date follows the family timezone", () => {
  const instant = new Date("2026-11-25T20:00:00Z");
  assertEquals(localDate(instant, "UTC"), "2026-11-25");
  assertEquals(localDate(instant, "Asia/Manila"), "2026-11-26");
});
