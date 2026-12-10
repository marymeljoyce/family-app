# Product Requirements: Family Time & Development Tracker (v1)

Status: v1 is built, but its core assumption is untested. This PRD was written to depend on the test in `problem-validation.md`, which has not been run; the app was built ahead of it. If that test hits its stop threshold, this document should be revised or dropped. Targets marked "guess" have no data behind them yet.

## 1. Problem statement

Parents of young children can't easily see how their family's time is actually spent: which child got focused attention, which areas of development were covered, and how the load was split between partners. This leaves them with guilt that doesn't lead to action and arguments based on memory, rather than a short, specific list of things they could change next week.

## 2. Target users

**Primary:** a parent of one or more children aged 0 to 8 in a two-parent household where at least one parent works full time, starting with families in the Philippines. Single-child families are included. The reference persona is a mother in her 30s with children aged about 4 and 2. She works hybrid and her partner works full time in an office. Her phone is free mostly after 8:30pm. (Source: the author's own household. It hasn't been checked against other parents. See `problem-validation.md`.)

**Secondary:** the other parent in the same family, who views and adds to the same record.

**Not users:** the children. They have no accounts and their profiles are managed by a parent (CLAUDE.md, and enforced in the schema by `members_child_no_account`).

## 3. Goals for v1

1. A parent can log an activity in a few taps after the children are asleep, including who was involved, which child, roughly how long, and which development domain it covered.
2. Both parents in a family can see and add to the same record.
3. Once a week, each family gets a summary that names up to 3 specific gaps (called "opportunities" in the app, as CLAUDE.md requires) drawn from their own logs. Each gap refers to a child, a domain or type of time, and a number. Only gaps that actually fire are shown. A quiet week, or a single-child family, may get fewer, and the summary never pads with a generic one.
4. For each gap, the parent can mark whether it is real. This gives us the main quality signal.

## 4. Non-goals for v1, with reasons

These are deferred, not rejected. The reasons are the author's.

| Deferred | Reason |
|---|---|
| Child accounts | Privacy law and simplicity. Profiles managed by a parent avoid collecting data directly from minors. (The author didn't name a specific law. For a Philippine launch the relevant one is likely the Data Privacy Act of 2012. Legal review hasn't been done.) |
| Clinical assessment | We aren't clinicians. The app describes how time was spent and doesn't diagnose or score a child's development. |
| Two-way calendar sync | Sync is the hardest part to build and keep correct. The schema already has `events.external_id` so sync can be added later without redesigning. |
| Chores | Chores are task tracking, not development, and would blur the product's focus. |
| Chat | It would duplicate the family messaging apps people already use. |

## 5. Core user stories

1. As a parent, I log an activity in under 30 seconds after bedtime, so that recording the day doesn't become another chore. (The 30-second figure is a guess.)
2. As a parent, I mark which child an activity was for and which development domain it touched, so that the weekly summary can show balance between children and across domains.
3. As a parent, I mark whether I led the activity, was present for it, or the child did it on their own, so that the summary reflects actual involvement and not just time spent nearby.
4. As a parent, I see the activities my partner logged, so that we both work from the same record instead of memory.
5. As a parent, I get one weekly summary that names up to 3 specific opportunities from our own week, so that I know what to change rather than feeling vaguely behind.
6. As a parent, I mark each opportunity as real or not real, so that the app learns what matters to my family, and so that we can measure whether the summary is useful.
7. As a parent, I mark an event as private, so that personal or couple time can count towards balance without being shown in detail to my partner. (The schema already supports `events.is_private`. Whether parents want this in v1 is a guess.)
8. As a parent, I add my children's profiles without them needing accounts, so that I control their data.

## 6. Success metrics

Measurement assumes v1 has basic event logging plus the per-gap "real / not real" mark. That mark is stored in `insight_feedback`.

| Metric | Target | How it is measured |
|---|---|---|
| **Weekly logging consistency.** Share of active families who log on 4 or more distinct days in a week | 50% of families at week 4 (guess) | Count of distinct local dates (`families.timezone`) with at least one `events` row created by a member of that family, per week. |
| **Week-4 retention.** Share of families who signed up and are still logging in their 4th week | 40% (guess) | Families with at least one logged event in week 4 after their first event, divided by families who logged anything in week 1. |
| **Summary names a real gap.** Share of gaps shown that the parent marks "real" | 60% or more (guess; same threshold as the validation test) | Per-gap thumbs up or down recorded against each `insights` row. Gaps with no response are reported separately, not counted as "not real". |
| **Summary is specific, not generic.** Share of gaps that pass the author's weekly hand review | 90% or more (guess) | Each week the author reviews every gap shown and marks it specific if it names a child, a domain or type of time, and a number from that family's logs (e.g. "Mia had 0 one-on-one sessions"). Generic advice ("try reading more") fails. This is a check on our side, separate from what the parent thinks. |
| **Response rate on gaps.** Share of gaps that get any real / not-real mark | 50% or more (guess) | Gaps with a response divided by gaps shown. If this is low, the "real gap" metric above isn't trustworthy. |
| **Time to log** | Median under 30 seconds (guess) | Client timestamp from opening the log screen to saving the event. |
| **Second parent participation.** Share of active families where both parents logged at least once in the week | 30% (guess) | Count of distinct `members.user_id` with role `parent` creating events per family per week. |

How the metrics relate: logging consistency and the "real gap" rate are the two that decide whether v1 works. The rest explain why it did or didn't.

Scale caveat: with a solo developer and a first group of about 10 to 30 families, all percentages will be noisy. Read week-to-week changes with caution.

## 7. Explicitly out of scope for v1

- Child accounts or any login for children.
- Any clinical, diagnostic or developmental-delay scoring, and any wording that suggests one.
- Two-way calendar sync with Google or Apple.
- One-way, read-only calendar import. This is the **first candidate for v2**, because it would greatly reduce how much parents have to log by hand, which is the riskiest assumption. It's left out of v1 to keep the build small and to find out first whether parents will log by hand at all.
- Chores, task lists and allowances.
- In-app chat or messaging.
- Comparisons between families, leaderboards, or any ranking of parents.
- Scoring a parent's or child's performance. Gaps are worded as opportunities, not failures.
- Milestones and photo journalling, even though the schema has a `milestones` table. (This is a judgment call to keep v1 small. Reconsider it if parents ask.)
- Goals, even though the schema has a `goals` table. (Same reasoning. Possibly v1.1.)
- Web or desktop clients. (Changed since: a web build was added and deployed so the project can be viewed in a browser.)

## 8. Risks

1. **Parents won't log.** This is the riskiest assumption. If logging takes effort and pays off only once a week, the habit may not form. Mitigation: run the validation test first, keep logging to a few taps, and send one reminder at the time parents actually have free.
2. **The summary is generic.** If a model writes the gaps freely, it may fall back on age-based advice, which is the same failure as existing apps. Mitigation: work out the gaps with fixed rules over the logged data, such as zero one-on-one time for a child or zero activities in a domain. Use the model only to word them, and review them by hand each week. (This design choice is the author's suggestion here, not a decision yet.)
3. **Partial logging gives false gaps.** If only one parent logs, the summary will undercount the other parent's involvement and could make the load between partners look worse than it is. That would damage trust and could start an argument.
4. **The tone comes across as judgment.** Even when worded as "opportunities", a list of what a child missed can feel like an accusation. The test should ask directly how the summary felt.
5. **Privacy.** The app stores data about minors and about the relationship between partners. Row-level security is in place (migration `20261123000000`). The service-role key must stay out of app code (CLAUDE.md). Legal review for the Philippines hasn't been done.
6. **Solo project.** There's no one else to run the weekly hand review, user support and development at the same time. The hand review won't scale past a few dozen families.
7. **Biased early sample.** Early users come from the author's own groups, so early metrics will probably look better than they would with strangers.

## 9. Open questions

1. Resolved: the per-gap real / not-real response is stored in `insight_feedback`, with policies that let parents write their own response.
2. Partly resolved: rules in SQL work out the gaps, and the model only chooses among them and words them (`spec.md`). The cost per family per week is still unmeasured.
3. What counts as "active" for the metrics: signed up, at least one child added, or at least one event logged?
4. How should the summary handle weeks where only one parent logged, given risk 3?
5. Which data privacy obligations apply for a Philippine launch, and does storing children's birthdates and activity history need explicit consent wording at sign-up?
6. For single-child families, which gap rules apply? The balance-between-children rules don't, so these families may get fewer gaps each week.

Resolved: the persona is the hybrid parent; single-child families are in the target; calendar import is deferred to v2 as the first candidate.
