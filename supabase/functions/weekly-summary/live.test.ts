// Live AI-path tests against the real Anthropic API (docs/spec.md section 13).
// Skipped unless you opt in, because each run costs money (estimate: about
// $0.03-0.05, unmeasured).
//
// Run: RUN_LIVE_AI=1 ANTHROPIC_API_KEY=... deno test --allow-env --allow-net \
//        --config supabase/functions/weekly-summary/deno.json \
//        supabase/functions/weekly-summary/live.test.ts

import Anthropic from "@anthropic-ai/sdk";
import { assert, assertEquals } from "@std/assert";
import { createHandler, MODEL_TIMEOUT_MS } from "./handler.ts";
import { validateOutput } from "./validate.ts";
import { bundleA, clone, FAMILY_ID, rulesOutputA } from "./test_fixtures.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

// Reading env needs --allow-env; without it the test is skipped, not crashed.
function readEnv(name: string): string | undefined {
  return Deno.permissions.querySync({ name: "env", variable: name }).state === "granted"
    ? Deno.env.get(name)
    : undefined;
}

const enabled = readEnv("RUN_LIVE_AI") === "1" && !!readEnv("ANTHROPIC_API_KEY");

Deno.test({
  name: "live: the real model names the pinned gaps and passes validation (AC1, AC2, AC3)",
  ignore: !enabled,
  fn: async () => {
    const client = new Anthropic();
    const saved: Any[] = [];
    const handler = createHandler({
      apiKey: readEnv("ANTHROPIC_API_KEY"),
      model: { parse: (params: Any, options: Any) => client.beta.messages.parse(params, options) },
      storeFor: () => ({
        weeklyStats: () => Promise.resolve(clone(bundleA)),
        weeklyRules: () => Promise.resolve(clone(rulesOutputA)),
        findCachedRun: () => Promise.resolve(null),
        aiCallStats: () => Promise.resolve({ today: 0, last_at: null }),
        saveRun: (run: Any) => {
          saved.push(run);
          return Promise.resolve({ run_id: "live" });
        },
      }),
      now: () => new Date(),
      timeoutMs: MODEL_TIMEOUT_MS,
    });

    const res = await handler(
      new Request("http://localhost/weekly-summary", {
        method: "POST",
        headers: { Authorization: "Bearer live", "content-type": "application/json" },
        body: JSON.stringify({ family_id: FAMILY_ID }),
      }),
    );
    const body = await res.json();
    assertEquals(body.source, "ai", `fell back to rules: ${saved[0]?.error}`);

    const kinds = body.opportunities.map((o: Any) => `${o.kind}:${o.member_refs.join(",")}`);
    assert(kinds.some((k: string) => k.startsWith("one_on_one_zero:") && k.includes("C2")), kinds.join(" | "));
    assert(kinds.some((k: string) => k.startsWith("personal_time_zero:") && k.includes("P1")), kinds.join(" | "));

    const check = validateOutput(bundleA.stats as Any, { summary: body.summary, opportunities: body.opportunities }) as Any;
    assertEquals(check.ok, true, check.reason);
    console.log(`tokens: in ${saved[0].input_tokens}, out ${saved[0].output_tokens}`);
  },
});
