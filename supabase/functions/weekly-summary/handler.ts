// Edge Function logic for the weekly summary (docs/spec.md sections 1, 8-11).
// Dependencies are passed in so the handler can be tested without the network;
// index.ts wires the real Anthropic and Supabase clients.

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

import { PROMPT_VERSION, serializeStats, SYSTEM_PROMPT } from "./prompt.ts";
import { WeeklyOutputSchema } from "./schema.ts";
import type { StatsBundle } from "./types.ts";
import { validateOutput } from "./validate.ts";

export const MODEL_ID = "claude-opus-5-5";
export const MODEL_TIMEOUT_MS = 30_000;
export const MAX_TOKENS = 4000;
export const AI_CALLS_PER_DAY = 3;
export const MIN_SECONDS_BETWEEN_AI_CALLS = 60;
export const DEFAULT_GLOBAL_DAILY_CAP = 500;

export type RunSource = "ai" | "rules" | "empty";

export interface ModelResponse {
  stop_reason: string | null;
  parsed_output: unknown;
  usage: { input_tokens: number; output_tokens: number };
  model?: string;
}

export interface ModelClient {
  // deno-lint-ignore no-explicit-any
  parse(params: any, options: { signal: AbortSignal }): Promise<ModelResponse>;
}

export interface RulesOutput {
  summary: string;
  opportunities: unknown[];
}

export interface CachedRun extends RulesOutput {
  run_id: string;
  source: string;
  insight_ids?: string[];
}

export interface RunRecord {
  family_id: string;
  week_start: string;
  source: RunSource;
  stats_hash: string;
  prompt_version: string;
  model: string | null;
  summary: string;
  opportunities: unknown[];
  input_tokens: number | null;
  output_tokens: number | null;
  error: string | null;
  model_called: boolean;
  rate_limited: boolean;
  refs: Record<string, string>;
  slot_times: StatsBundle["slot_times"];
}

export interface Store {
  weeklyStats(familyId: string, weekStart: string | null): Promise<StatsBundle>;
  weeklyRules(familyId: string, weekStart: string | null): Promise<RulesOutput>;
  findCachedRun(query: {
    familyId: string;
    weekStart: string;
    statsHash: string;
    promptVersion: string;
  }): Promise<CachedRun | null>;
  aiCallStats(
    familyId: string,
    weekStart: string,
  ): Promise<{ today: number; last_at: string | null; global_today?: number }>;
  saveRun(run: RunRecord): Promise<{ run_id: string; insight_ids?: string[] }>;
}

export interface HandlerDeps {
  apiKey: string | undefined;
  model: ModelClient;
  storeFor: (jwt: string) => Store;
  now: () => Date;
  timeoutMs: number;
  globalDailyCap?: number;
}

/** A store failure with the HTTP status to return, e.g. 403 for "not a parent". */
/** What failed underneath a StoreError, returned to the app for its console log. */
export type StoreErrorDetail = {
  /** The database call that failed, e.g. "rpc weekly_stats". */
  op: string;
  /** Postgres SQLSTATE or PostgREST code, e.g. "21000". */
  code?: string;
  message: string;
};

export class StoreError extends Error {
  constructor(message: string, readonly status: number, readonly detail?: StoreErrorDetail) {
    super(message);
  }
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type ModelOutcome =
  | { ok: true; summary: string; opportunities: unknown[]; usage: ModelResponse["usage"]; model: string }
  | { ok: false; error: string; usage: ModelResponse["usage"] | null };

function classifyError(err: unknown, timedOut: boolean): string {
  if (timedOut || err instanceof Anthropic.APIConnectionTimeoutError) return "api_timeout";
  if (err instanceof Anthropic.RateLimitError) return "api_rate_limited";
  return "api_error";
}

export function createHandler(deps: HandlerDeps): (req: Request) => Promise<Response> {
  const globalCap = deps.globalDailyCap ?? DEFAULT_GLOBAL_DAILY_CAP;

  async function callModel(bundle: StatsBundle): Promise<ModelOutcome> {
    const params = {
      model: MODEL_ID,
      max_tokens: MAX_TOKENS,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: zodOutputFormat(WeeklyOutputSchema) },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: serializeStats(bundle.stats) }],
    };

    const controller = new AbortController();
    const timeout = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error("timeout")));
    });
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs);

    let response: ModelResponse;
    try {
      const call = deps.model.parse(params, { signal: controller.signal });
      // Whichever promise loses the race must not become an unhandled rejection.
      call.catch(() => {});
      timeout.catch(() => {});
      response = await Promise.race([call, timeout]);
    } catch (err) {
      return { ok: false, error: classifyError(err, controller.signal.aborted), usage: null };
    } finally {
      clearTimeout(timer);
    }

    const usage = response.usage ?? null;
    if (response.stop_reason === "max_tokens") return { ok: false, error: "stop_max_tokens", usage };
    if (response.stop_reason === "refusal") return { ok: false, error: "stop_refusal", usage };
    if (response.stop_reason !== "end_turn") return { ok: false, error: "stop_other", usage };
    if (response.parsed_output == null) return { ok: false, error: "parse_failed", usage };

    const check = validateOutput(bundle.stats, response.parsed_output);
    if (!check.ok) return { ok: false, error: check.reason, usage };
    return {
      ok: true,
      summary: check.value.summary,
      opportunities: check.value.opportunities,
      usage,
      model: response.model ?? MODEL_ID,
    };
  }

  return async function handle(req: Request): Promise<Response> {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return json(405, { error: "Use POST." });

    const auth = req.headers.get("Authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(auth);
    if (!match) return json(401, { error: "Sign in to see your weekly summary." });
    const jwt = match[1];

    let body: { family_id?: unknown; week_start?: unknown };
    try {
      body = await req.json();
    } catch {
      return json(400, { error: "Request body must be JSON." });
    }
    const familyId = body?.family_id;
    const weekStart = body?.week_start ?? null;
    if (typeof familyId !== "string" || !UUID.test(familyId)) {
      return json(400, { error: "family_id must be a uuid." });
    }
    if (weekStart !== null && (typeof weekStart !== "string" || !DATE.test(weekStart))) {
      return json(400, { error: "week_start must be a date (YYYY-MM-DD) or null." });
    }

    const store = deps.storeFor(jwt);

    try {
      const bundle = await store.weeklyStats(familyId, weekStart);
      const stats = bundle.stats;
      const week = stats.week.start_local;
      const statsHash = await sha256Hex(JSON.stringify(stats));
      const base = {
        week: stats.week,
        refs: bundle.refs,
        facts: stats.facts,
        slot_times: bundle.slot_times,
      };

      const record = (r: Partial<RunRecord> & Pick<RunRecord, "source" | "summary" | "opportunities">): RunRecord => ({
        family_id: familyId,
        week_start: week,
        stats_hash: statsHash,
        prompt_version: PROMPT_VERSION,
        model: null,
        input_tokens: null,
        output_tokens: null,
        error: null,
        model_called: false,
        rate_limited: false,
        refs: bundle.refs,
        slot_times: bundle.slot_times,
        ...r,
      });

      const respond = (run: RunRecord, saved: { run_id: string; insight_ids?: string[] }) =>
        json(200, {
          ...base,
          source: run.source,
          summary: run.summary,
          opportunities: run.opportunities,
          run_id: saved.run_id,
          insight_ids: saved.insight_ids ?? [],
          ...(run.rate_limited ? { rate_limited: true } : {}),
        });

      // Nothing logged: no model call, no cards.
      const done = stats.facts.find((f) => f.id === stats.data_quality.done_events);
      if (!done || done.value === 0) {
        const run = record({ source: "empty", summary: "", opportunities: [] });
        return respond(run, await store.saveRun(run));
      }

      // Unchanged statistics: reuse the stored AI result.
      const cached = await store.findCachedRun({
        familyId,
        weekStart: week,
        statsHash,
        promptVersion: PROMPT_VERSION,
      });
      if (cached) {
        return json(200, {
          ...base,
          source: cached.source,
          summary: cached.summary,
          opportunities: cached.opportunities,
          run_id: cached.run_id,
          insight_ids: cached.insight_ids ?? [],
        });
      }

      const useRules = async (extra: Partial<RunRecord>) => {
        const rules = await store.weeklyRules(familyId, week);
        const run = record({
          source: "rules",
          summary: rules.summary,
          opportunities: rules.opportunities,
          ...extra,
        });
        return respond(run, await store.saveRun(run));
      };

      if (!deps.apiKey) return await useRules({ error: "no_api_key" });

      const calls = await store.aiCallStats(familyId, week);
      const sinceLast = calls.last_at
        ? (deps.now().getTime() - new Date(calls.last_at).getTime()) / 1000
        : Infinity;
      if (
        calls.today >= AI_CALLS_PER_DAY ||
        sinceLast < MIN_SECONDS_BETWEEN_AI_CALLS ||
        (calls.global_today ?? 0) >= globalCap
      ) {
        return await useRules({ error: "rate_limited", rate_limited: true });
      }

      const outcome = await callModel(bundle);
      if (!outcome.ok) {
        return await useRules({
          error: outcome.error,
          model_called: true,
          model: MODEL_ID,
          input_tokens: outcome.usage?.input_tokens ?? null,
          output_tokens: outcome.usage?.output_tokens ?? null,
        });
      }

      const run = record({
        source: "ai",
        summary: outcome.summary,
        opportunities: outcome.opportunities,
        model: outcome.model,
        model_called: true,
        input_tokens: outcome.usage.input_tokens,
        output_tokens: outcome.usage.output_tokens,
      });
      return respond(run, await store.saveRun(run));
    } catch (err) {
      if (err instanceof StoreError) {
        return json(err.status, err.detail ? { error: err.message, detail: err.detail } : { error: err.message });
      }
      console.error("weekly-summary failed", err);
      return json(500, { error: "We couldn't build this week's summary just now." });
    }
  };
}
