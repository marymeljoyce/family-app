// Checks a model response against the statistics it was given
// (docs/spec.md section 6). Checks run in order; the first failure is the reason.

import { type WeeklyOutput, WeeklyOutputSchema } from "./schema.ts";
import type { Candidate, WeeklyStats } from "./types.ts";

export type ReasonCode =
  | "schema_invalid"
  | "count_wrong"
  | "candidate_unknown"
  | "candidate_duplicate"
  | "pinned_missing"
  | "candidate_mismatch"
  | "slot_invalid"
  | "bad_token"
  | "fact_out_of_scope"
  | "number_in_text"
  | "tone_word"
  | "too_long";

export type ValidationResult =
  | { ok: true; value: WeeklyOutput }
  | { ok: false; reason: ReasonCode };

const TOKEN = /\{(fact|member):([A-Za-z0-9]+)\}/g;
const BRACE = /[{}]/;
const NUMBER_WORDS =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|hundred|once|twice|half|double|dozen|single)\b|\bcouple of\b/i;
const TONE_WORDS =
  /\b(fail|fails|failed|failing|neglect\w*|behind|lacking|poor|bad|worst|guilt\w*|must)\b|\bshould have\b/i;

// Word limits: the spec's targets plus about 20% tolerance.
const MAX_WORDS = { summary: 72, title: 10, description: 60, suggested_activity: 36 };

const SEVERITY_RANK: Record<string, number> = { low: 1, medium: 2, high: 3 };

function fail(reason: ReasonCode): ValidationResult {
  return { ok: false, reason };
}

function sameSet(a: string[], b: string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Text with tokens and the fixed phrase "one-on-one" removed. */
function bareText(text: string): string {
  return text.replace(TOKEN, " ").replace(/one-on-one/gi, " ");
}

export function validateOutput(stats: WeeklyStats, output: unknown): ValidationResult {
  const parsed = WeeklyOutputSchema.safeParse(output);
  if (!parsed.success) return fail("schema_invalid");
  const out = parsed.data;

  // Count. Candidates of one kind may be grouped, so the minimum is
  // min(2, number of distinct kinds). Never more cards than candidates.
  const n = stats.candidates.length;
  const kinds = new Set(stats.candidates.map((c) => c.kind)).size;
  const min = n === 0 ? 0 : Math.min(2, kinds);
  const max = Math.min(3, n);
  const k = out.opportunities.length;
  if (k < min || k > max) return fail("count_wrong");

  // Candidates exist and appear at most once.
  const byId = new Map<string, Candidate>(stats.candidates.map((c) => [c.id, c]));
  const seen = new Set<string>();
  for (const opp of out.opportunities) {
    if (opp.candidate_ids.length === 0) return fail("candidate_unknown");
    for (const id of opp.candidate_ids) {
      if (!byId.has(id)) return fail("candidate_unknown");
      if (seen.has(id)) return fail("candidate_duplicate");
      seen.add(id);
    }
  }

  // Every pinned candidate is shown.
  for (const c of stats.candidates) {
    if (c.pinned && !seen.has(c.id)) return fail("pinned_missing");
  }

  // kind, severity and members are copied from the candidates.
  for (const opp of out.opportunities) {
    const cands = opp.candidate_ids.map((id) => byId.get(id)!);
    if (cands.some((c) => c.kind !== opp.kind)) return fail("candidate_mismatch");
    const maxSeverity = Math.max(...cands.map((c) => SEVERITY_RANK[c.severity] ?? 0));
    if ((SEVERITY_RANK[opp.severity] ?? -1) !== maxSeverity) return fail("candidate_mismatch");
    if (!sameSet(opp.member_refs, cands.flatMap((c) => c.members))) return fail("candidate_mismatch");
  }

  // Slots come from the candidates' options.
  for (const opp of out.opportunities) {
    if (opp.suggested_slot_id === null) continue;
    const options = opp.candidate_ids.flatMap((id) => byId.get(id)!.slot_options);
    if (!options.includes(opp.suggested_slot_id)) return fail("slot_invalid");
  }

  // Tokens are well formed and refer to things that exist.
  const factIds = new Set(stats.facts.map((f) => f.id));
  const memberRefs = new Set(stats.members.map((m) => m.ref));
  const texts = [
    out.summary,
    ...out.opportunities.flatMap((o) => [o.title, o.description, o.suggested_activity]),
  ];
  for (const text of texts) {
    for (const [, type, ref] of text.matchAll(TOKEN)) {
      if (type === "fact" ? !factIds.has(ref) : !memberRefs.has(ref)) return fail("bad_token");
    }
    if (BRACE.test(text.replace(TOKEN, ""))) return fail("bad_token");
  }

  // Inside an opportunity, only its candidates' facts may be used.
  for (const opp of out.opportunities) {
    const allowed = new Set(opp.candidate_ids.flatMap((id) => byId.get(id)!.fact_ids));
    for (const text of [opp.title, opp.description, opp.suggested_activity]) {
      for (const [, type, ref] of text.matchAll(TOKEN)) {
        if (type === "fact" && !allowed.has(ref)) return fail("fact_out_of_scope");
      }
    }
  }

  // No numbers outside tokens, so no number can disagree with the input.
  for (const text of texts) {
    const bare = bareText(text);
    if (/\d/.test(bare) || NUMBER_WORDS.test(bare)) return fail("number_in_text");
  }

  for (const text of texts) {
    if (TONE_WORDS.test(bareText(text))) return fail("tone_word");
  }

  if (wordCount(out.summary) > MAX_WORDS.summary) return fail("too_long");
  for (const opp of out.opportunities) {
    if (wordCount(opp.title) > MAX_WORDS.title) return fail("too_long");
    if (wordCount(opp.description) > MAX_WORDS.description) return fail("too_long");
    if (wordCount(opp.suggested_activity) > MAX_WORDS.suggested_activity) return fail("too_long");
  }

  return { ok: true, value: out };
}
