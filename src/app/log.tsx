import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import {
  Button,
  Choice,
  colors,
  ErrorText,
  Field,
  LoadingView,
  MultiChoice,
  Notice,
  Screen,
  Title,
} from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/errors';
import { familyMembers, familyTimezone, logActivity } from '@/lib/logActivity';
import {
  DOMAINS,
  type DomainKey,
  durationMinutes,
  type Involvement,
  INVOLVEMENTS,
  localDate,
  type LogMember,
  TIME_TYPES,
  type TimeType,
  validateLogInput,
} from '@/lib/logInput';
import { myMemberId } from '@/lib/weeklySummary';

// Log something that happened: what kind of time it was, who was there, how a
// parent was involved, and what each child got from it.
export default function LogActivity() {
  const { family } = useAuth();
  const [members, setMembers] = useState<LogMember[] | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [timezone, setTimezone] = useState('UTC');
  const [loadError, setLoadError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [timeType, setTimeType] = useState<TimeType>('family');
  const [involvement, setInvolvement] = useState<Involvement | null>(null);
  const [attendees, setAttendees] = useState<string[]>([]);
  const [lead, setLead] = useState<string | null>(null);
  const [domains, setDomains] = useState<Record<string, DomainKey[]>>({});
  const [isPrivate, setIsPrivate] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedTitle, setSavedTitle] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!family) return;
    setLoadError(null);
    try {
      const [m, id, tz] = await Promise.all([familyMembers(family.id), myMemberId(family.id), familyTimezone(family.id)]);
      setMembers(m);
      setMe(id);
      setTimezone(tz);
      setDate(localDate(new Date(), tz));
      if (id) setAttendees([id]);
    } catch (e) {
      console.error('[log] loading family details failed:', e);
      setLoadError(errorMessage(e, "We couldn't load your family just now."));
    }
  }, [family]);

  useEffect(() => {
    load();
  }, [load]);

  const parents = useMemo(() => (members ?? []).filter((m) => m.role === 'parent'), [members]);
  const attendingChildren = useMemo(
    () => (members ?? []).filter((m) => m.role === 'child' && attendees.includes(m.id)),
    [members, attendees],
  );
  const attendingParents = parents.filter((p) => attendees.includes(p.id));

  function toggleAttendee(id: string) {
    const next = attendees.includes(id) ? attendees.filter((a) => a !== id) : [...attendees, id];
    setAttendees(next);
    if (lead && !next.includes(lead)) setLead(null);
  }

  function chooseInvolvement(value: Involvement) {
    // Tapping the selected option again clears it: involvement is optional.
    const next = involvement === value ? null : value;
    setInvolvement(next);
    if (next === 'parent_led' && !lead && me && attendees.includes(me)) setLead(me);
    if (next !== 'parent_led') setLead(null);
  }

  function toggleDomain(childId: string, key: DomainKey) {
    setDomains((d) => {
      const current = d[childId] ?? [];
      return { ...d, [childId]: current.includes(key) ? current.filter((k) => k !== key) : [...current, key] };
    });
  }

  function reset() {
    setTitle('');
    setStarts('');
    setEnds('');
    setInvolvement(null);
    setLead(null);
    setDomains({});
    setIsPrivate(false);
    setAttendees(me ? [me] : []);
  }

  async function save() {
    if (!family || !members) return;
    const input = {
      title,
      date: date.trim(),
      starts: starts.trim(),
      ends: ends.trim(),
      timeType,
      involvement,
      attendees,
      lead,
      domains,
      isPrivate,
    };
    const problem = validateLogInput(input, members, localDate(new Date(), timezone));
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await logActivity(family.id, input);
      setSavedTitle(input.title.trim());
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't save that just now.");
    } finally {
      setSaving(false);
    }
  }

  if (!members) {
    if (loadError) {
      return (
        <Screen>
          <ErrorText>{loadError}</ErrorText>
          <Button title="Try again" onPress={load} />
        </Screen>
      );
    }
    return <LoadingView />;
  }

  const validTimes = /^\d{2}:\d{2}$/.test(starts) && /^\d{2}:\d{2}$/.test(ends) && starts !== ends;

  return (
    <Screen>
      <Title subtitle="Something that already happened. A rough time is fine.">Log an activity</Title>

      {savedTitle ? <Notice>Saved “{savedTitle}”. Log another, or go back.</Notice> : null}

      <Field label="What was it?" placeholder="Reading before bed" value={title} onChangeText={setTitle} />
      <Field label="Date" hint="YYYY-MM-DD" value={date} onChangeText={setDate} autoCapitalize="none" />
      <View style={styles.times}>
        <View style={styles.time}>
          <Field label="Started" placeholder="18:00" value={starts} onChangeText={setStarts} autoCapitalize="none" />
        </View>
        <View style={styles.time}>
          <Field label="Ended" placeholder="18:30" value={ends} onChangeText={setEnds} autoCapitalize="none" />
        </View>
      </View>
      {validTimes && durationMinutes(starts, ends) > 0 && ends < starts ? (
        <Text style={styles.hint}>Ends after midnight.</Text>
      ) : null}

      <Choice label="What kind of time?" options={TIME_TYPES} value={timeType} onChange={setTimeType} />

      <MultiChoice
        label="Who was there?"
        options={members.map((m) => ({ value: m.id, label: m.id === me ? `${m.display_name} (you)` : m.display_name }))}
        values={attendees}
        onToggle={toggleAttendee}
      />

      <Choice label="How was a parent involved? (optional)" options={INVOLVEMENTS} value={involvement} onChange={chooseInvolvement} />

      {involvement === 'parent_led' ? (
        attendingParents.length > 0 ? (
          <Choice
            label="Who led it?"
            options={attendingParents.map((p) => ({ value: p.id, label: p.display_name }))}
            value={lead}
            onChange={setLead}
          />
        ) : (
          <Text style={styles.hint}>Add the parent who led it to “Who was there?”.</Text>
        )
      ) : null}

      {attendingChildren.map((child) => (
        <MultiChoice
          key={child.id}
          label={`What did ${child.display_name} get from it? (optional)`}
          options={DOMAINS}
          values={domains[child.id] ?? []}
          onToggle={(key) => toggleDomain(child.id, key)}
        />
      ))}

      <View style={styles.privateRow}>
        <View style={styles.privateText}>
          <Text style={styles.label}>Keep this private</Text>
          <Text style={styles.hint}>Only you see the details. It still counts toward your weekly totals.</Text>
        </View>
        <Switch value={isPrivate} onValueChange={setIsPrivate} accessibilityLabel="Keep this private" />
      </View>

      <ErrorText>{error}</ErrorText>
      <Button title="Save" onPress={save} loading={saving} />
      <Button title="Done" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  times: { flexDirection: 'row', gap: 12 },
  time: { flex: 1 },
  hint: { fontSize: 13, color: colors.muted },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
  privateRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  privateText: { flex: 1, gap: 2 },
});
