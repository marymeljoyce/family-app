// Shared fixtures for the weekly-summary tests.
// They mirror the examples in docs/spec.md sections 3.2 and 4.1.
// Refs (P1, C2, ...) are what the model sees; REFS maps them to member uuids,
// which must never reach the model.

export const FAMILY_ID = "22222222-2222-4222-8222-00000000000a";

export const REFS: Record<string, string> = {
  P1: "33333333-3333-4333-8333-0000000000a1",
  P2: "33333333-3333-4333-8333-0000000000a2",
  C1: "33333333-3333-4333-8333-0000000000a3",
  C2: "33333333-3333-4333-8333-0000000000a4",
};

export const NAMES: Record<string, string> = {
  P1: "Ana",
  P2: "Ben",
  C1: "Leo",
  C2: "Mia",
};

export function clone<T>(value: T): T {
  return structuredClone(value);
}

// Two parents, two children (4 and 2). C2 had no one-on-one time, P1 had no
// personal time: both pinned.
export const statsA = {
  schema_version: 1,
  week: { start_local: "2026-11-16", end_local_exclusive: "2026-11-23", timezone: "Asia/Manila" },
  data_quality: {
    done_events: "F1",
    days_with_logs: "F2",
    parents_who_logged: ["P1", "P2"],
    parent_count: 2,
    thin_data: false,
  },
  members: [
    { ref: "P1", role: "parent" },
    { ref: "P2", role: "parent" },
    { ref: "C1", role: "child", age_years: 4 },
    { ref: "C2", role: "child", age_years: 2 },
  ],
  facts: [
    { id: "F1", key: "done_events", subject: "family", label: "activities logged this week", value: 17, unit: "events" },
    { id: "F2", key: "days_with_logs", subject: "family", label: "days with at least one log", value: 6, unit: "days" },
    { id: "F3", key: "one_on_one_minutes", subject: "C1", label: "one-on-one minutes this week", value: 75, unit: "minutes" },
    { id: "F4", key: "one_on_one_minutes", subject: "C2", label: "one-on-one minutes this week", value: 0, unit: "minutes" },
    { id: "F9", key: "domain_minutes:language", subject: "C2", label: "language minutes this week", value: 20, unit: "minutes" },
    { id: "F10", key: "domain_minutes_prev4_avg:language", subject: "C2", label: "language minutes, average of previous 4 weeks", value: 70, unit: "minutes" },
    { id: "F21", key: "time_type_minutes:personal", subject: "P1", label: "personal minutes this week", value: 0, unit: "minutes" },
    { id: "F30", key: "parent_led_share:P1", subject: "family", label: "share of parent-led minutes led by P1", value: 82, unit: "percent" },
  ],
  candidates: [
    { id: "K1", kind: "one_on_one_zero", severity: "high", pinned: true, members: ["C2"], fact_ids: ["F4", "F3"], suggested_parent: "P2", slot_options: ["S1", "S4"] },
    { id: "K2", kind: "personal_time_zero", severity: "high", pinned: true, members: ["P1"], fact_ids: ["F21"], slot_options: ["S2"] },
    { id: "K3", kind: "domain_drop", severity: "medium", pinned: false, members: ["C2"], fact_ids: ["F9", "F10"], slot_options: ["S1", "S4"] },
    { id: "K4", kind: "load_imbalance", severity: "medium", pinned: false, members: ["P1", "P2"], fact_ids: ["F30"], slot_options: [] },
  ],
  slots: [
    { id: "S1", day_label: "Tuesday", part_of_day: "late afternoon", for_members: ["C2", "P2"] },
    { id: "S2", day_label: "Thursday", part_of_day: "evening", for_members: ["P1"] },
    { id: "S4", day_label: "Saturday", part_of_day: "weekend morning", for_members: ["C2", "P2"] },
  ],
};

export const SLOT_TIMES = {
  S1: { starts_at: "2026-11-24T09:30:00Z", ends_at: "2026-11-24T10:30:00Z" },
  S2: { starts_at: "2026-11-26T12:30:00Z", ends_at: "2026-11-26T13:00:00Z" },
  S4: { starts_at: "2026-11-28T01:30:00Z", ends_at: "2026-11-28T02:30:00Z" },
};

// What public.weekly_stats returns: only `stats` may be sent to the model.
export const bundleA = { stats: statsA, refs: REFS, slot_times: SLOT_TIMES };

// A response that passes every check in spec section 6.
export const validOutputA = {
  summary:
    "A full week, with {fact:F1} logged across {fact:F2}. {member:C1} got plenty of one-on-one time, and there are some easy openings for {member:C2} and for {member:P1}.",
  opportunities: [
    {
      candidate_ids: ["K1"],
      kind: "one_on_one_zero",
      severity: "high",
      member_refs: ["C2"],
      title: "One-on-one time for {member:C2}",
      description: "{member:C2} had {fact:F4} of one-on-one time this week, compared with {fact:F3} for {member:C1}.",
      suggested_activity: "A short picture-book session together, letting {member:C2} turn the pages.",
      suggested_slot_id: "S1",
    },
    {
      candidate_ids: ["K2"],
      kind: "personal_time_zero",
      severity: "high",
      member_refs: ["P1"],
      title: "A little time for {member:P1}",
      description: "{member:P1} had {fact:F21} of personal time logged this week.",
      suggested_activity: "A walk, a book, or anything just for you after the kids are asleep.",
      suggested_slot_id: "S2",
    },
    {
      candidate_ids: ["K3"],
      kind: "domain_drop",
      severity: "medium",
      member_refs: ["C2"],
      title: "More talking and reading with {member:C2}",
      description: "Language activities for {member:C2} came to {fact:F9}, down from an average of {fact:F10} over recent weeks.",
      suggested_activity: "Naming things together on a walk or at bath time.",
      suggested_slot_id: "S4",
    },
  ],
};

// Stand-in for what public.weekly_opportunities_rules returns.
export const rulesOutputA = {
  summary: "{fact:F1} logged across {fact:F2}.",
  opportunities: [
    {
      candidate_ids: ["K1"],
      kind: "one_on_one_zero",
      severity: "high",
      member_refs: ["C2"],
      title: "One-on-one time for {member:C2}",
      description: "{member:C2} had {fact:F4} of one-on-one time this week.",
      suggested_activity: "Some time with just you and {member:C2}, doing something {member:C2} picks.",
      suggested_slot_id: "S1",
    },
    {
      candidate_ids: ["K2"],
      kind: "personal_time_zero",
      severity: "high",
      member_refs: ["P1"],
      title: "A little time for {member:P1}",
      description: "{member:P1} had {fact:F21} of personal time logged this week.",
      suggested_activity: "Something just for you, whatever helps you recharge.",
      suggested_slot_id: "S2",
    },
  ],
};

// A week with nothing logged.
export const bundleEmpty = {
  stats: {
    ...clone(statsA),
    data_quality: { done_events: "F1", days_with_logs: "F2", parents_who_logged: [], parent_count: 2, thin_data: true },
    facts: [
      { id: "F1", key: "done_events", subject: "family", label: "activities logged this week", value: 0, unit: "events" },
      { id: "F2", key: "days_with_logs", subject: "family", label: "days with at least one log", value: 0, unit: "days" },
    ],
    candidates: [],
    slots: [],
  },
  refs: REFS,
  slot_times: {},
};

// One parent, one child, exactly one candidate fires. No family time windows,
// so no slots.
export const statsSingleChild = {
  schema_version: 1,
  week: { start_local: "2026-11-16", end_local_exclusive: "2026-11-23", timezone: "UTC" },
  data_quality: { done_events: "F1", days_with_logs: "F2", parents_who_logged: ["P1"], parent_count: 1, thin_data: true },
  members: [
    { ref: "P1", role: "parent" },
    { ref: "C1", role: "child", age_years: 5 },
  ],
  facts: [
    { id: "F1", key: "done_events", subject: "family", label: "activities logged this week", value: 1, unit: "events" },
    { id: "F2", key: "days_with_logs", subject: "family", label: "days with at least one log", value: 1, unit: "days" },
    { id: "F5", key: "time_type_minutes:personal", subject: "P1", label: "personal minutes this week", value: 0, unit: "minutes" },
  ],
  candidates: [
    { id: "K1", kind: "personal_time_zero", severity: "high", pinned: true, members: ["P1"], fact_ids: ["F5"], slot_options: [] },
  ],
  slots: [],
};

export const validOutputSingleChild = {
  summary: "Only a few activities were logged, so this is a partial picture.",
  opportunities: [
    {
      candidate_ids: ["K1"],
      kind: "personal_time_zero",
      severity: "high",
      member_refs: ["P1"],
      title: "A little time for {member:P1}",
      description: "{member:P1} had {fact:F5} of personal time logged this week.",
      suggested_activity: "Something just for you, whatever helps you recharge.",
      suggested_slot_id: null,
    },
  ],
};
