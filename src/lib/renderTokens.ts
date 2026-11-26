// Turns {member:REF} and {fact:ID} tokens into names and formatted values
// (docs/spec.md section 4.2). Used for both AI and rule-based results.
// Keep this file free of React Native imports: the Deno tests import it.

export type RenderFact = { id: string; value: number; unit: string };

export type RenderContext = {
  /** Ref (P1, C2, ...) to display name. */
  names: Record<string, string>;
  facts: RenderFact[];
};

const TOKEN = /\{(fact|member):([A-Za-z0-9]+)\}/g;

function plural(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`;
}

/** A fact's value with its unit, e.g. "1 hr 15 min", "17 activities", "82%". */
export function formatFact(fact: { value: number; unit: string }): string {
  const v = fact.value;
  switch (fact.unit) {
    case 'minutes': {
      if (v < 60) return `${v} min`;
      const hours = Math.floor(v / 60);
      const minutes = v % 60;
      return minutes === 0 ? `${hours} hr` : `${hours} hr ${minutes} min`;
    }
    case 'events':
      return plural(v, 'activity', 'activities');
    case 'days':
      return plural(v, 'day', 'days');
    case 'sessions':
      return plural(v, 'session', 'sessions');
    case 'percent':
      return `${v}%`;
    default:
      return String(v);
  }
}

/** Replaces every token. Throws on an unknown token rather than showing raw braces. */
export function renderText(text: string, ctx: RenderContext): string {
  return text.replace(TOKEN, (_match, type: string, ref: string) => {
    if (type === 'member') {
      const name = ctx.names[ref];
      if (name === undefined) throw new Error(`Unknown member token: ${ref}`);
      return name;
    }
    const fact = ctx.facts.find((f) => f.id === ref);
    if (!fact) throw new Error(`Unknown fact token: ${ref}`);
    return formatFact(fact);
  });
}
