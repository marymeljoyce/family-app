// Shapes shared by the weekly-summary function. See docs/spec.md section 3.2.

export type FactUnit = "minutes" | "sessions" | "events" | "days" | "percent";

export interface Fact {
  id: string;
  key: string;
  subject: string;
  label: string;
  value: number;
  unit: FactUnit | string;
}

export interface Candidate {
  id: string;
  kind: string;
  severity: string;
  pinned: boolean;
  members: string[];
  fact_ids: string[];
  suggested_parent?: string;
  domain?: string;
  slot_options: string[];
}

export interface Slot {
  id: string;
  day_label: string;
  part_of_day: string;
  for_members: string[];
}

/** The object sent to the model. Holds no names, birthdates, titles or ids. */
export interface WeeklyStats {
  schema_version: number;
  week: { start_local: string; end_local_exclusive: string; timezone: string };
  data_quality: {
    done_events: string;
    days_with_logs: string;
    parents_who_logged: string[];
    parent_count: number;
    thin_data: boolean;
  };
  members: Array<{ ref: string; role: string; age_years?: number }>;
  facts: Fact[];
  candidates: Candidate[];
  slots: Slot[];
}

/** What public.weekly_stats returns. Only `stats` may leave for Anthropic. */
export interface StatsBundle {
  stats: WeeklyStats;
  refs: Record<string, string>;
  slot_times: Record<string, { starts_at: string; ends_at: string }>;
  timezone_fallback?: boolean;
}
