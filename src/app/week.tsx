import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { OpportunityCard } from '@/components/OpportunityCard';
import { Button, colors, ErrorText, LoadingView, Notice, Screen, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { type RenderContext, renderText } from '@/lib/renderTokens';
import {
  fetchWeeklySummary,
  formatSlot,
  hasTimeWindows,
  memberNames,
  myMemberId,
  recordFeedback,
  type WeeklySummary,
} from '@/lib/weeklySummary';

// The weekly view (docs/spec.md section 4.2): summary, up to three cards, and
// a "real / not really" answer on each.
export default function Week() {
  const { family } = useAuth();
  const [summary, setSummary] = useState<WeeklySummary | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [memberId, setMemberId] = useState<string | null>(null);
  const [windowsSet, setWindowsSet] = useState(true);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!family) return;
    setLoading(true);
    setError(null);
    try {
      const [s, n, me, w] = await Promise.all([
        fetchWeeklySummary(family.id),
        memberNames(family.id),
        myMemberId(family.id),
        hasTimeWindows(family.id),
      ]);
      setSummary(s);
      setNames(n);
      setMemberId(me);
      setWindowsSet(w);
      setAnswers({});
    } catch (e) {
      console.error('[week] loading the dashboard failed:', e);
      setError(e instanceof Error ? e.message : "We couldn't load this week's summary just now.");
    } finally {
      setLoading(false);
    }
  }, [family]);

  useEffect(() => {
    load();
  }, [load]);

  const ctx: RenderContext | null = useMemo(() => {
    if (!summary) return null;
    const byRef: Record<string, string> = {};
    for (const [ref, id] of Object.entries(summary.refs)) byRef[ref] = names[id] ?? 'Someone';
    return { names: byRef, facts: summary.facts };
  }, [summary, names]);

  if (loading) return <LoadingView />;

  return (
    <Screen>
      <Title subtitle={summary ? `Week of ${summary.week.start_local}` : undefined}>This week</Title>

      <ErrorText>{error}</ErrorText>
      {error ? <Button title="Try again" variant="secondary" onPress={load} /> : null}

      {summary && ctx ? <SummaryBody summary={summary} ctx={ctx} /> : null}

      {summary && ctx
        ? summary.opportunities.map((opp, i) => {
            const insightId = summary.insight_ids[i];
            const slot = opp.suggested_slot_id ? summary.slot_times[opp.suggested_slot_id] : undefined;
            return (
              <OpportunityCard
                key={insightId ?? i}
                opportunity={opp}
                ctx={ctx}
                slotText={slot ? formatSlot(slot, summary.week.timezone) : null}
                answer={insightId ? answers[insightId] ?? null : null}
                onAnswer={
                  insightId && memberId
                    ? async (isReal) => {
                        await recordFeedback(insightId, memberId, isReal);
                        setAnswers((a) => ({ ...a, [insightId]: isReal }));
                      }
                    : undefined
                }
              />
            );
          })
        : null}

      {summary && summary.source !== 'empty' && !windowsSet ? (
        <Notice>
          Add the times that usually work for your family, and the summary can suggest a time for each idea.
        </Notice>
      ) : null}

      {summary && summary.source !== 'empty' ? (
        <Text style={styles.footnote}>
          {summary.source === 'ai' ? 'Written with AI from your logged activities.' : 'Based on your logged activities.'}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <Button title="Times that work for us" variant="secondary" onPress={() => router.push('/time-windows')} />
        <Button title="Back" variant="secondary" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}

function SummaryBody({ summary, ctx }: { summary: WeeklySummary; ctx: RenderContext }) {
  if (summary.source === 'empty') {
    return (
      <Notice>
        Nothing logged for this week yet. Log a few activities and your weekly summary will appear here.
      </Notice>
    );
  }
  let text: string;
  try {
    text = renderText(summary.summary, ctx);
  } catch {
    text = '';
  }
  return text ? <Text style={styles.summary}>{text}</Text> : null;
}

const styles = StyleSheet.create({
  summary: { fontSize: 16, lineHeight: 23, color: colors.text },
  footnote: { fontSize: 13, color: colors.muted },
  actions: { gap: 8 },
});
