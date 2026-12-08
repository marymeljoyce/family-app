// Acceptance tests for the Edge Function handler (docs/spec.md sections 8-13).
// Run: deno test --config supabase/functions/weekly-summary/deno.json supabase/functions/weekly-summary/
//
// Contract under test (handler.ts):
//   createHandler({ apiKey, model, storeFor, now, timeoutMs }) -> (req: Request) => Promise<Response>
//   model.parse(params, { signal })  mirrors client.beta.messages.parse
//   storeFor(jwt) -> {
//     weeklyStats(familyId, weekStart | null)  -> { stats, refs, slot_times }
//     weeklyRules(familyId, weekStart | null)  -> { summary, opportunities }
//     findCachedRun({ familyId, weekStart, statsHash, promptVersion }) -> run | null
//     aiCallStats(familyId, weekStart) -> { today, last_at }
//     saveRun(run) -> { run_id }
//   }
// No real network calls: the model and the store are stubs.

import Anthropic from "@anthropic-ai/sdk";
import { assert, assertEquals, assertMatch, assertNotEquals } from "@std/assert";
import { createHandler, MODEL_ID, MODEL_TIMEOUT_MS, StoreError } from "./handler.ts";
import {
  bundleA,
  bundleEmpty,
  clone,
  FAMILY_ID,
  REFS,
  rulesOutputA,
  SLOT_TIMES,
  validOutputA,
} from "./test_fixtures.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

type ModelFn = (params: Any, options: { signal: AbortSignal }) => Promise<Any>;

const okModel: ModelFn = () =>
  Promise.resolve({
    stop_reason: "end_turn",
    parsed_output: clone(validOutputA),
    usage: { input_tokens: 3000, output_tokens: 1200 },
  });

function setup(opts: {
  apiKey?: string | undefined;
  model?: ModelFn;
  bundle?: Any;
  cached?: Any;
  aiCalls?: { today: number; last_at: string | null };
  timeoutMs?: number;
  statsError?: Error;
} = {}) {
  const calls = {
    model: [] as Any[],
    saved: [] as Any[],
    cacheLookups: [] as Any[],
    statsArgs: [] as Any[],
    jwts: [] as string[],
  };
  const store = {
    weeklyStats: (familyId: string, weekStart: string | null) => {
      calls.statsArgs.push({ familyId, weekStart });
      if (opts.statsError) return Promise.reject(opts.statsError);
      return Promise.resolve(clone(opts.bundle ?? bundleA));
    },
    weeklyRules: () => Promise.resolve(clone(rulesOutputA)),
    findCachedRun: (query: Any) => {
      calls.cacheLookups.push(query);
      return Promise.resolve(opts.cached ?? null);
    },
    aiCallStats: () => Promise.resolve(opts.aiCalls ?? { today: 0, last_at: null }),
    saveRun: (run: Any) => {
      calls.saved.push(run);
      return Promise.resolve({ run_id: "run-1" });
    },
  };
  const handler = createHandler({
    apiKey: "apiKey" in opts ? opts.apiKey : "test-key",
    model: {
      parse: (params: Any, options: { signal: AbortSignal }) => {
        calls.model.push(params);
        return (opts.model ?? okModel)(params, options);
      },
    },
    storeFor: (jwt: string) => {
      calls.jwts.push(jwt);
      return store;
    },
    now: () => new Date("2026-11-26T04:00:00Z"),
    timeoutMs: opts.timeoutMs ?? 1000,
  });
  return { handler, calls };
}

function request(body: Any = { family_id: FAMILY_ID }, auth: string | null = "Bearer user-jwt") {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth) headers.Authorization = auth;
  return new Request("http://localhost/weekly-summary", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

async function run(opts: Parameters<typeof setup>[0] = {}, body?: Any) {
  const { handler, calls } = setup(opts);
  const res = await handler(request(body));
  return { res, body: await res.json(), calls };
}

// --- Auth -------------------------------------------------------------------

Deno.test("rejects a request with no Authorization header", async () => {
  const { handler, calls } = setup();
  const res = await handler(request(undefined, null));
  await res.body?.cancel();
  assertEquals(res.status, 401);
  assertEquals(calls.model.length, 0);
});

Deno.test("uses the caller's JWT for every database call", async () => {
  const { calls } = await run();
  assert(calls.jwts.length > 0);
  for (const jwt of calls.jwts) assertEquals(jwt, "user-jwt");
});

Deno.test("passes week_start through, or null for the last completed week", async () => {
  const a = await run({}, { family_id: FAMILY_ID, week_start: "2026-11-09" });
  assertEquals(a.calls.statsArgs[0], { familyId: FAMILY_ID, weekStart: "2026-11-09" });
  const b = await run();
  assertEquals(b.calls.statsArgs[0], { familyId: FAMILY_ID, weekStart: null });
});

// --- AI path ----------------------------------------------------------------

Deno.test("AI path: a valid response is returned and saved", async () => {
  const { res, body, calls } = await run();
  assertEquals(res.status, 200);
  assertEquals(body.source, "ai");
  assertEquals(body.summary, validOutputA.summary);
  assertEquals(body.opportunities.length, 3);
  // The app needs these to render names, values and times.
  assertEquals(body.refs, REFS);
  assertEquals(body.facts, bundleA.stats.facts);
  assertEquals(body.slot_times, SLOT_TIMES);
  assertEquals(calls.saved.length, 1);
  assertEquals(calls.saved[0].source, "ai");
  assertEquals(calls.saved[0].input_tokens, 3000);
  assertEquals(calls.saved[0].output_tokens, 1200);
  assertEquals(calls.saved[0].model, "claude-opus-5-5");
});

Deno.test("AI path: request uses the model, effort, schema and fallbacks in spec section 10.3", async () => {
  const { calls } = await run();
  assertEquals(MODEL_ID, "claude-opus-5-5");
  const params = calls.model[0];
  assertEquals(params.model, "claude-opus-5-5");
  assertEquals(params.max_tokens, 4000);
  assertEquals(params.output_config.effort, "low");
  assert(params.output_config.format, "structured output format is set");
  assertEquals(params.fallbacks, "default");
  assert(params.betas.includes("server-side-fallback-2026-07-01"));
  assertEquals(params.tools, undefined);
  assertEquals(params.thinking, undefined);
  const userText = JSON.stringify(params.messages);
  assert(userText.includes("<weekly_stats>"));
});

// --- AC16: what is sent to Anthropic ------------------------------------------

Deno.test("AC16: no uuids, exact times or ids leave for Anthropic", async () => {
  const { calls } = await run();
  const sent = JSON.stringify(calls.model[0]);
  for (const uuid of [...Object.values(REFS), FAMILY_ID]) {
    assert(!sent.includes(uuid), `request contains uuid ${uuid}`);
  }
  for (const slot of Object.values(SLOT_TIMES)) {
    assert(!sent.includes(slot.starts_at), "request contains an exact slot time");
  }
  assert(!sent.includes('"refs"'), "request contains the refs map");
  assert(!sent.includes('"slot_times"'), "request contains slot_times");
});

// --- AC7: no API key --------------------------------------------------------------

Deno.test("AC7: with no API key, rules are returned and the model isn't called", async () => {
  const { res, body, calls } = await run({ apiKey: undefined });
  assertEquals(res.status, 200);
  assertEquals(body.source, "rules");
  assertEquals(body.opportunities, rulesOutputA.opportunities);
  assertEquals(calls.model.length, 0);
  assertEquals(calls.saved[0].source, "rules");
  assertEquals(calls.saved[0].error, "no_api_key");
});

// --- AC8: malformed responses ---------------------------------------------------

Deno.test("AC8: malformed or cut-off responses fall back to rules with a reason", async () => {
  const cases: Array<[string, Any]> = [
    ["parse_failed", { stop_reason: "end_turn", parsed_output: null, usage: { input_tokens: 1, output_tokens: 1 } }],
    ["stop_max_tokens", { stop_reason: "max_tokens", parsed_output: null, usage: { input_tokens: 1, output_tokens: 1 } }],
    ["stop_refusal", { stop_reason: "refusal", parsed_output: null, usage: { input_tokens: 1, output_tokens: 1 } }],
  ];
  for (const [reason, response] of cases) {
    const { res, body, calls } = await run({ model: () => Promise.resolve(response) });
    assertEquals(res.status, 200, reason);
    assertEquals(body.source, "rules", reason);
    assertEquals(calls.saved[0].error, reason);
  }
});

Deno.test("AC3: a response with a number in the text falls back to rules", async () => {
  const bad = clone(validOutputA);
  bad.opportunities[0].description = "{member:C2} had 4 sessions.";
  const { body, calls } = await run({
    model: () => Promise.resolve({ stop_reason: "end_turn", parsed_output: bad, usage: { input_tokens: 1, output_tokens: 1 } }),
  });
  assertEquals(body.source, "rules");
  assertEquals(calls.saved[0].error, "number_in_text");
});

Deno.test("AC5: a response missing a pinned gap falls back to rules", async () => {
  const bad = clone(validOutputA);
  bad.opportunities = [bad.opportunities[0], bad.opportunities[2]];
  const { body, calls } = await run({
    model: () => Promise.resolve({ stop_reason: "end_turn", parsed_output: bad, usage: { input_tokens: 1, output_tokens: 1 } }),
  });
  assertEquals(body.source, "rules");
  assertEquals(calls.saved[0].error, "pinned_missing");
});

// --- AC9: timeout ----------------------------------------------------------------

Deno.test("AC9: production timeout is 30 seconds", () => {
  assertEquals(MODEL_TIMEOUT_MS, 30_000);
});

Deno.test("AC9: a model call that hangs falls back to rules after the timeout", async () => {
  const hang: ModelFn = (_params, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    });
  const started = Date.now();
  const { body, calls } = await run({ model: hang, timeoutMs: 50 });
  const elapsed = Date.now() - started;
  assert(elapsed < 1000, `took ${elapsed} ms`);
  assertEquals(body.source, "rules");
  assertEquals(calls.saved[0].error, "api_timeout");
});

// --- Rate limits and API errors -------------------------------------------------------

Deno.test("a 429 from the API falls back to rules", async () => {
  const rateLimited: ModelFn = () =>
    Promise.reject(
      new Anthropic.RateLimitError(
        429,
        { type: "error", error: { type: "rate_limit_error", message: "rate limited" } },
        "rate limited",
        new Headers(),
      ),
    );
  const { body, calls } = await run({ model: rateLimited });
  assertEquals(body.source, "rules");
  assertEquals(calls.saved[0].error, "api_rate_limited");
});

Deno.test("any other API error falls back to rules", async () => {
  const { body, calls } = await run({ model: () => Promise.reject(new Error("boom")) });
  assertEquals(body.source, "rules");
  assertEquals(calls.saved[0].error, "api_error");
});

// --- AC10: our own rate limit and cache ---------------------------------------------------

Deno.test("AC10: the 4th AI call for a family today uses rules and makes no model call", async () => {
  const { body, calls } = await run({ aiCalls: { today: 3, last_at: "2026-11-26T01:00:00Z" } });
  assertEquals(calls.model.length, 0);
  assertEquals(body.source, "rules");
  assertEquals(body.rate_limited, true);
});

Deno.test("AC10: a second AI call within 60 seconds uses rules", async () => {
  const { body, calls } = await run({ aiCalls: { today: 1, last_at: "2026-11-26T03:59:30Z" } });
  assertEquals(calls.model.length, 0);
  assertEquals(body.rate_limited, true);
});

Deno.test("AC10: a call after 60 seconds, under the daily cap, goes to the model", async () => {
  const { body, calls } = await run({ aiCalls: { today: 2, last_at: "2026-11-26T03:58:00Z" } });
  assertEquals(calls.model.length, 1);
  assertEquals(body.source, "ai");
  assertNotEquals(body.rate_limited, true);
});

Deno.test("AC10: unchanged statistics return the cached run, even over the cap", async () => {
  const cached = { run_id: "run-0", source: "ai", summary: validOutputA.summary, opportunities: validOutputA.opportunities };
  const { body, calls } = await run({ cached, aiCalls: { today: 3, last_at: "2026-11-26T03:59:30Z" } });
  assertEquals(calls.model.length, 0);
  assertEquals(body.source, "ai");
  assertEquals(body.run_id, "run-0");
  assertNotEquals(body.rate_limited, true);
  assertMatch(calls.cacheLookups[0].statsHash, /^[0-9a-f]{64}$/);
  assert(typeof calls.cacheLookups[0].promptVersion === "string");
});

Deno.test("the cache key changes when, and only when, the statistics change", async () => {
  const a = await run();
  const b = await run();
  const changed = clone(bundleA);
  changed.stats.facts[0].value = 18;
  const c = await run({ bundle: changed });
  assertEquals(a.calls.cacheLookups[0].statsHash, b.calls.cacheLookups[0].statsHash);
  assertNotEquals(a.calls.cacheLookups[0].statsHash, c.calls.cacheLookups[0].statsHash);
});

// --- AC11: empty week ---------------------------------------------------------------------

Deno.test("AC11: a week with nothing logged makes no model call and shows no cards", async () => {
  const { res, body, calls } = await run({ bundle: bundleEmpty });
  assertEquals(res.status, 200);
  assertEquals(calls.model.length, 0);
  assertEquals(body.source, "empty");
  assertEquals(body.opportunities, []);
  assertEquals(calls.saved[0].source, "empty");
});

// --- Database errors --------------------------------------------------------------------

Deno.test("a database error keeps its friendly message and returns what failed for the app's log", async () => {
  const detail = { op: "rpc weekly_stats", code: "21000", message: "UPDATE requires a WHERE clause" };
  const { res, body, calls } = await run({
    statsError: new StoreError("We couldn't reach your family's data just now.", 502, detail),
  });
  assertEquals(res.status, 502);
  assertEquals(body.error, "We couldn't reach your family's data just now.");
  assertEquals(body.detail, detail);
  assertEquals(calls.model.length, 0);
});
