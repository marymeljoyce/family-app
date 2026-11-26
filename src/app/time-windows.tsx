import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, colors, ErrorText, Field, Notice, Screen, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';

// Times that usually work for the family: the only source of suggested slots
// (docs/spec.md section 7.5). Kept deliberately simple for v1.

type Purpose = 'child_time' | 'personal' | 'any';
type TimeWindow = { id: string; weekday: number; starts_at: string; ends_at: string; purpose: Purpose };

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PURPOSES: { value: Purpose; label: string }[] = [
  { value: 'child_time', label: 'Time with the kids' },
  { value: 'personal', label: 'Time for me' },
  { value: 'any', label: 'Either' },
];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export default function TimeWindows() {
  const { family } = useAuth();
  const [windows, setWindows] = useState<TimeWindow[]>([]);
  const [weekday, setWeekday] = useState(1);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [purpose, setPurpose] = useState<Purpose>('child_time');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!family) return;
    const { data, error: e } = await supabase
      .from('family_time_windows')
      .select('id, weekday, starts_at, ends_at, purpose')
      .eq('family_id', family.id)
      .order('weekday')
      .order('starts_at');
    if (e) setError(e.message);
    else setWindows((data ?? []) as TimeWindow[]);
  }, [family]);

  useEffect(() => {
    load();
  }, [load]);

  async function add() {
    if (!family) return;
    if (!TIME.test(start) || !TIME.test(end)) {
      setError('Use 24-hour times like 17:30.');
      return;
    }
    if (end <= start) {
      setError('The end time needs to be after the start time.');
      return;
    }
    setSaving(true);
    setError(null);
    // The current user's member id is only needed for "Time for me" windows.
    let memberId: string | null = null;
    if (purpose === 'personal') {
      const { data: auth } = await supabase.auth.getUser();
      const { data } = await supabase
        .from('members')
        .select('id')
        .eq('family_id', family.id)
        .eq('user_id', auth.user?.id ?? '')
        .maybeSingle();
      memberId = data?.id ?? null;
    }
    const { error: e } = await supabase.from('family_time_windows').insert({
      family_id: family.id,
      member_id: memberId,
      weekday,
      starts_at: start,
      ends_at: end,
      purpose,
    });
    setSaving(false);
    if (e) {
      setError(e.message);
      return;
    }
    setStart('');
    setEnd('');
    load();
  }

  async function remove(id: string) {
    const { error: e } = await supabase.from('family_time_windows').delete().eq('id', id);
    if (e) setError(e.message);
    else load();
  }

  return (
    <Screen>
      <Title subtitle="When does your family usually have a little free time? Suggestions only use these times.">
        Times that work for us
      </Title>

      {windows.length === 0 ? <Notice>No times added yet.</Notice> : null}
      {windows.map((w) => (
        <View key={w.id} style={styles.row}>
          <Text style={styles.rowText}>
            {DAYS[w.weekday - 1]} {w.starts_at.slice(0, 5)} to {w.ends_at.slice(0, 5)} ·{' '}
            {PURPOSES.find((p) => p.value === w.purpose)?.label}
          </Text>
          <Pressable onPress={() => remove(w.id)} accessibilityRole="button" accessibilityLabel="Remove this time">
            <Text style={styles.remove}>Remove</Text>
          </Pressable>
        </View>
      ))}

      <Text style={styles.heading}>Add a time</Text>
      <Choice options={DAYS.map((d, i) => ({ value: i + 1, label: d }))} value={weekday} onChange={setWeekday} />
      <Field label="Starts" placeholder="17:30" value={start} onChangeText={setStart} autoCapitalize="none" />
      <Field label="Ends" placeholder="18:30" value={end} onChangeText={setEnd} autoCapitalize="none" />
      <Choice options={PURPOSES} value={purpose} onChange={setPurpose} />
      <ErrorText>{error}</ErrorText>
      <Button title="Add" onPress={add} loading={saving} />
      <Button title="Done" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

function Choice<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.choices}>
      {options.map((o) => (
        <Pressable
          key={String(o.value)}
          onPress={() => onChange(o.value)}
          accessibilityRole="button"
          accessibilityState={{ selected: o.value === value }}
          style={[styles.choice, o.value === value && styles.choiceSelected]}
        >
          <Text style={[styles.choiceText, o.value === value && styles.choiceTextSelected]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: 14,
  },
  rowText: { fontSize: 15, color: colors.text, flexShrink: 1 },
  remove: { fontSize: 14, color: colors.error },
  heading: { fontSize: 16, fontWeight: '600', color: colors.text, marginTop: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12 },
  choiceSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  choiceText: { fontSize: 14, color: colors.text },
  choiceTextSelected: { color: '#fff', fontWeight: '600' },
});
