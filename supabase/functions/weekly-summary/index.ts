// Supabase Edge Function: POST { family_id, week_start? } -> weekly summary.
// Uses the caller's JWT for every database call, so RLS and the functions'
// parent checks apply. Never uses the service-role key (CLAUDE.md).
//
// Secrets: set ANTHROPIC_API_KEY with `supabase secrets set`. Without it the
// function still answers, from the rule-based path.

import Anthropic from "@anthropic-ai/sdk";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  type CachedRun,
  createHandler,
  DEFAULT_GLOBAL_DAILY_CAP,
  MODEL_TIMEOUT_MS,
  type RunRecord,
  type Store,
  StoreError,
} from "./handler.ts";
import type { StatsBundle } from "./types.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const apiKey = Deno.env.get("ANTHROPIC_API_KEY") || undefined;
const globalDailyCap = Number(Deno.env.get("AI_DAILY_CAP") ?? DEFAULT_GLOBAL_DAILY_CAP);

const anthropic = apiKey
  ? new Anthropic({ apiKey, maxRetries: 1, timeout: MODEL_TIMEOUT_MS })
  : null;

type DbError = { code?: string; message: string; details?: string | null; hint?: string | null };

// PostgREST error codes from the database functions -> HTTP status. The full
// error goes to the function logs; op, code and message go back to the app so
// it can log them to the browser console (details/hint can hold row values).
function storeError(op: string, error: DbError): StoreError {
  console.error(`[weekly-summary] ${op} failed`, {
    code: error.code,
    message: error.message,
    details: error.details,
    hint: error.hint,
  });
  const detail = { op, code: error.code, message: error.message };
  if (error.code === "42501") return new StoreError("Only parents in this family can see its summary.", 403, detail);
  if (error.code === "22023") return new StoreError(error.message, 400, detail);
  return new StoreError("We couldn't reach your family's data just now.", 502, detail);
}

function supabaseStore(jwt: string): Store {
  const db: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    async weeklyStats(familyId, weekStart) {
      const { data, error } = await db.rpc("weekly_stats", { p_family_id: familyId, p_week_start: weekStart });
      if (error) throw storeError("rpc weekly_stats", error);
      return data as StatsBundle;
    },
    async weeklyRules(familyId, weekStart) {
      const { data, error } = await db.rpc("weekly_opportunities_rules", {
        p_family_id: familyId,
        p_week_start: weekStart,
      });
      if (error) throw storeError("rpc weekly_opportunities_rules", error);
      return data;
    },
    async findCachedRun({ familyId, weekStart, statsHash, promptVersion }) {
      const { data, error } = await db
        .from("insight_runs")
        .select("id, source, summary, opportunities")
        .eq("family_id", familyId)
        .eq("week_start", weekStart)
        .eq("stats_hash", statsHash)
        .eq("prompt_version", promptVersion)
        .eq("source", "ai")
        .is("error", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw storeError("select insight_runs (cache lookup)", error);
      if (!data) return null;
      const { data: rows, error: insightsError } = await db
        .from("insights")
        .select("id")
        .eq("run_id", data.id)
        .order("rank", { ascending: true });
      if (insightsError) throw storeError("select insights (cached run)", insightsError);
      const run: CachedRun = {
        run_id: data.id,
        source: data.source,
        summary: data.summary ?? "",
        opportunities: data.opportunities ?? [],
        insight_ids: (rows ?? []).map((r: { id: string }) => r.id),
      };
      return run;
    },
    async aiCallStats(familyId, weekStart) {
      const { data, error } = await db.rpc("weekly_ai_call_stats", {
        p_family_id: familyId,
        p_week_start: weekStart,
      });
      if (error) throw storeError("rpc weekly_ai_call_stats", error);
      return data;
    },
    async saveRun(run: RunRecord) {
      const { data, error } = await db.rpc("save_weekly_run", { p_run: run });
      if (error) throw storeError("rpc save_weekly_run", error);
      return data;
    },
  };
}

const handler = createHandler({
  apiKey,
  model: {
    parse: (params, options) => {
      if (!anthropic) throw new Error("ANTHROPIC_API_KEY is not set");
      return anthropic.beta.messages.parse(params, options);
    },
  },
  storeFor: supabaseStore,
  now: () => new Date(),
  timeoutMs: MODEL_TIMEOUT_MS,
  globalDailyCap,
});

Deno.serve(handler);
