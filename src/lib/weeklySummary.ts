import {
  FunctionsFetchError,
  FunctionsHttpError,
  FunctionsRelayError,
} from '@supabase/supabase-js';

import type { RenderFact } from './renderTokens';
import { supabase } from './supabase';

export type Severity = 'low' | 'medium' | 'high';

export type Opportunity = {
  candidate_ids: string[];
  kind: string;
  severity: Severity;
  member_refs: string[];
  title: string;
  description: string;
  suggested_activity: string;
  suggested_slot_id: string | null;
};

export type WeeklySummary = {
  source: 'ai' | 'rules' | 'empty';
  summary: string;
  opportunities: Opportunity[];
  /** Ref (P1, C2, ...) to member id. */
  refs: Record<string, string>;
  facts: RenderFact[];
  slot_times: Record<string, { starts_at: string; ends_at: string }>;
  week: { start_local: string; end_local_exclusive: string; timezone: string };
  run_id: string;
  /** One per opportunity, in the same order. Used for feedback. */
  insight_ids: string[];
  rate_limited?: boolean;
};

type StatsBundle = {
  stats: {
    week: WeeklySummary['week'];
    facts: RenderFact[];
    data_quality: { done_events: string };
  };
  refs: WeeklySummary['refs'];
  slot_times: WeeklySummary['slot_times'];
};

/**
 * This week's summary from the Edge Function. If the function can't be reached,
 * builds the rule-based result straight from the database so opportunities
 * still appear (docs/spec.md section 8).
 */
export async function fetchWeeklySummary(familyId: string, weekStart?: string): Promise<WeeklySummary> {
  const { data, error } = await supabase.functions.invoke('weekly-summary', {
    body: { family_id: familyId, week_start: weekStart ?? null },
  });
  if (!error) return data as WeeklySummary;

  if (error instanceof FunctionsFetchError || error instanceof FunctionsRelayError) {
    return fetchRulesDirect(familyId, weekStart);
  }
  if (error instanceof FunctionsHttpError) {
    const body = await error.context.json().catch(() => null);
    // body.detail is the underlying database error: { op, code, message }.
    console.error('[weekly-summary] function returned', error.context.status, body?.detail ?? body);
    throw new Error(body?.error ?? "We couldn't build this week's summary just now.");
  }
  throw error;
}

async function fetchRulesDirect(familyId: string, weekStart?: string): Promise<WeeklySummary> {
  const args = { p_family_id: familyId, p_week_start: weekStart ?? null };
  const stats = await supabase.rpc('weekly_stats', args);
  if (stats.error) {
    console.error('[weekly-summary] rpc weekly_stats failed', stats.error.code, stats.error);
    throw stats.error;
  }
  const rules = await supabase.rpc('weekly_opportunities_rules', args);
  if (rules.error) {
    console.error('[weekly-summary] rpc weekly_opportunities_rules failed', rules.error.code, rules.error);
    throw rules.error;
  }

  const bundle = stats.data as StatsBundle;
  const result = rules.data as { summary: string; opportunities: Opportunity[] };
  const done = bundle.stats.facts.find((f) => f.id === bundle.stats.data_quality.done_events);
  const source: WeeklySummary['source'] = !done || done.value === 0 ? 'empty' : 'rules';

  // Save the run so the cards get insight ids for feedback.
  const saved = await supabase.rpc('save_weekly_run', {
    p_run: {
      family_id: familyId,
      week_start: bundle.stats.week.start_local,
      source,
      stats_hash: 'app-direct',
      prompt_version: 'rules',
      summary: result.summary,
      opportunities: result.opportunities,
      error: 'function_unreachable',
      refs: bundle.refs,
      slot_times: bundle.slot_times,
    },
  });
  if (saved.error) throw saved.error;
  const { run_id, insight_ids } = saved.data as { run_id: string; insight_ids: string[] };

  return {
    source,
    summary: result.summary,
    opportunities: result.opportunities,
    refs: bundle.refs,
    facts: bundle.stats.facts,
    slot_times: bundle.slot_times,
    week: bundle.stats.week,
    run_id,
    insight_ids,
  };
}

/** Records (or changes) the signed-in parent's "is this real?" answer. */
export async function recordFeedback(insightId: string, memberId: string, isReal: boolean): Promise<void> {
  const { error } = await supabase
    .from('insight_feedback')
    .upsert({ insight_id: insightId, member_id: memberId, is_real: isReal }, { onConflict: 'insight_id,member_id' });
  if (error) throw error;
}

/** The signed-in user's member id in this family. */
export async function myMemberId(familyId: string): Promise<string | null> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data, error } = await supabase
    .from('members')
    .select('id')
    .eq('family_id', familyId)
    .eq('user_id', auth.user.id)
    .maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

/** Display names for everyone in the family, by member id. */
export async function memberNames(familyId: string): Promise<Record<string, string>> {
  const { data, error } = await supabase.from('members').select('id, display_name').eq('family_id', familyId);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((m: { id: string; display_name: string }) => [m.id, m.display_name]));
}

export async function hasTimeWindows(familyId: string): Promise<boolean> {
  const { count, error } = await supabase
    .from('family_time_windows')
    .select('id', { count: 'exact', head: true })
    .eq('family_id', familyId);
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** "Tuesday, 5:30 to 6:30 PM", in the family's timezone. */
export function formatSlot(slot: { starts_at: string; ends_at: string }, timeZone: string): string {
  const start = new Date(slot.starts_at);
  const end = new Date(slot.ends_at);
  const day = start.toLocaleDateString(undefined, { weekday: 'long', timeZone });
  const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone });
  return `${day}, ${time(start)} to ${time(end)}`;
}
