// The JSON the model must return (docs/spec.md section 4.1). Used both for
// structured outputs and for parsing. Lengths and cross-references can't be
// expressed in the API's JSON schema, so validate.ts checks those.

import { z } from "zod";

export const OPPORTUNITY_KINDS = [
  "one_on_one_zero",
  "one_on_one_imbalance",
  "domain_zero",
  "domain_drop",
  "personal_time_zero",
  "load_imbalance",
  "goal_shortfall",
] as const;

export const SEVERITIES = ["low", "medium", "high"] as const;

export const OpportunitySchema = z
  .object({
    candidate_ids: z.array(z.string()),
    kind: z.enum(OPPORTUNITY_KINDS),
    severity: z.enum(SEVERITIES),
    member_refs: z.array(z.string()),
    title: z.string(),
    description: z.string(),
    suggested_activity: z.string(),
    suggested_slot_id: z.string().nullable(),
  })
  .strict();

export const WeeklyOutputSchema = z
  .object({
    summary: z.string(),
    opportunities: z.array(OpportunitySchema),
  })
  .strict();

export type Opportunity = z.infer<typeof OpportunitySchema>;
export type WeeklyOutput = z.infer<typeof WeeklyOutputSchema>;
