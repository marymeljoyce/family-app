import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '@/components/ui';
import { type RenderContext, renderText } from '@/lib/renderTokens';
import type { Opportunity, Severity } from '@/lib/weeklySummary';

// Gentle labels instead of raw severity (docs/spec.md section 4.2).
const SEVERITY_LABEL: Record<Severity, string> = {
  high: 'Worth a look this week',
  medium: 'Something to consider',
  low: 'A small idea',
};

export function OpportunityCard({
  opportunity,
  ctx,
  slotText,
  answer,
  onAnswer,
}: {
  opportunity: Opportunity;
  ctx: RenderContext;
  /** e.g. "Tuesday, 5:30 to 6:30 PM", or null for no slot. */
  slotText: string | null;
  answer: boolean | null;
  onAnswer?: (isReal: boolean) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);

  async function answerWith(isReal: boolean) {
    if (!onAnswer || saving) return;
    setSaving(true);
    try {
      await onAnswer(isReal);
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.label}>{SEVERITY_LABEL[opportunity.severity]}</Text>
      <Text style={styles.title}>{renderText(opportunity.title, ctx)}</Text>
      <Text style={styles.body}>{renderText(opportunity.description, ctx)}</Text>
      <Text style={styles.body}>{renderText(opportunity.suggested_activity, ctx)}</Text>
      {slotText ? <Text style={styles.slot}>{slotText} looks free.</Text> : null}

      {onAnswer ? (
        <View style={styles.answers}>
          <AnswerButton title="Yes, this is real" selected={answer === true} disabled={saving} onPress={() => answerWith(true)} />
          <AnswerButton title="Not really" selected={answer === false} disabled={saving} onPress={() => answerWith(false)} />
        </View>
      ) : null}
    </View>
  );
}

function AnswerButton({
  title,
  selected,
  disabled,
  onPress,
}: {
  title: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      style={[styles.answer, selected && styles.answerSelected]}
    >
      <Text style={[styles.answerText, selected && styles.answerTextSelected]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, gap: 8 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  title: { fontSize: 18, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, lineHeight: 21, color: colors.text },
  slot: { fontSize: 15, color: colors.primary, fontWeight: '600' },
  answers: { flexDirection: 'row', gap: 8, marginTop: 4 },
  answer: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  answerSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  answerText: { fontSize: 14, color: colors.text },
  answerTextSelected: { color: '#fff', fontWeight: '600' },
});
