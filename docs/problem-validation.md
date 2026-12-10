# Problem Validation

Status: draft, written before any user interviews. The only direct evidence behind this document is the author's own experience as a parent. Everything else is labelled as an assumption or a guess.

## 1. The user

### Persona

A mother in her 30s living in the Philippines, with two children aged about 4 and 2. She lives in a two-parent household. She works hybrid, splitting her week between home and the office, and her partner works full time in an office. (Known: this household shape matches the author's.)

She is the parent who keeps the family schedule in her head and feels responsible for whether the children are getting what they need. (Assumption: this comes from the author's experience and has not been checked with other parents.)

### One representative weekday

- 6:00am. Wakes up, gets both children fed and dressed, and prepares for work.
- 7:00am. Drop-off.
- 8:00am to 5:00pm. Work, either at home or in the office depending on the day. Contact with the children during these hours is limited. (Assumption: on the days she works from home, work and family time blur together without adding real focused time with the children, and it gets harder to say afterwards who was with them and when.)
- 5:30pm. Pickup.
- 6:30pm. Dinner.
- 7:30pm. Bedtime routine for both children.
- After 8:30pm. Her phone is mostly free. This is the only realistic window for logging or reading anything, and it is also when she is most tired.

What the day shows: on a weekday she has about three hours with the children (5:30 to 8:30pm), and most of it goes to logistics such as travel, dinner and bedtime. Any focused one-on-one time has to fit inside those routines or wait for the weekend. (This is from the schedule above. How much of that window is actually logistics is an estimate.)

## 2. The problem and what it costs

The problem is a lack of visibility into how the family's time is actually spent. It shows up in three ways:

1. **Guilt about whether attention is balanced between the two children.** A 2-year-old and a 4-year-old need different things, and she can't tell whether one child is consistently getting less of her or her partner's focused time.
2. **Uncertainty about whether each child's development is on track.** She has no simple way to see whether a child's week included movement, language, play with others, creative or problem-solving activity, and chances to do things for themselves. The five domains in the schema (physical, language, social and emotional, cognitive and creative, independence) are a working list, not a clinical one.
3. **Uneven load between partners.** Without a shared record, any discussion of who did what relies on memory and turns into an argument rather than a plan.

**What it costs.** The author has felt all three. None of them has been measured. The likely costs are low-level guilt that doesn't lead to action, missed chances to fix an imbalance early, and friction between partners. These are assumptions. We don't know how severe the costs are, how often they come up, or whether other parents feel them strongly enough to change their behaviour.

## 3. Why now

The author gives three reasons. Each one is labelled with how well it is supported.

1. **Shared calendars are already normal, so much of the data exists.** (Assumption. It hasn't been checked how many Philippine families with young children keep a shared digital calendar, or whether the children's activities, rather than only work meetings, appear in it.)
2. **Model calls are now cheap enough to turn a week of events into a written summary.** (Broadly true as a general statement about pricing in 2026. The cost per family per week for this app has not been calculated.)
3. **Hybrid work makes schedules harder to read.** When one parent's location and availability change from day to day, it is harder to know who was actually with the children and when. (Assumption, based on the author's household.)

Caveat: reasons 1 and 2 explain why the app is now feasible to build. They don't show that parents want it now. Only reason 3 is about a change in the user's situation.

## 4. Existing alternatives and why each falls short

| Alternative | What it does | Why it falls short for this problem |
|---|---|---|
| Google Calendar (or another shared calendar) | Schedules events and shares them between partners. | It records plans but doesn't record what actually happened, which parent was involved, or which child benefited. It produces no summary and points out no imbalance. |
| Child-development apps | Give milestone checklists and activity ideas by age. | The advice is based on age, not on what actually happened. The app has no view of this family's real week, so it can't say what was missed. |
| Paper planner | Lets a parent write down plans and sometimes what happened. | Only one person sees it, it can't be totalled across a week, and spotting patterns is left to an already tired parent. |
| Doing nothing / memory | No effort. | This is the status quo that produces the guilt and the partner arguments described above. |

Caveat: the author hasn't watched anyone adopt one of these tools and then abandon it. The shortfalls above come from what each tool is designed to do, not from observed behaviour. It is possible that parents who feel this problem have already found a workaround we don't know about.

## 5. Riskiest assumption

**Tired parents will log activities at all, consistently enough over a week to produce a useful summary.**

This is the riskiest assumption because everything else depends on it. Without logs there is no summary, and without a summary there is nothing to name a gap. The persona's only free time is after 8:30pm, when she is at her most tired. Logging is a new chore that asks for effort before giving anything back.

There is a second risk that depends on the first: **even if parents log, the weekly summary has to name a gap the parent recognises as real.** A summary that says something generic ("try reading more") wouldn't justify the effort of logging.

## 6. The cheapest honest test (10 parents, one week)

### Setup

- **Who:** 10 parents recruited from school and family groups, as volunteers. Aim for parents with at least one child aged 0 to 8. Single-child families are part of the target, so include some. Make sure several have two or more children, so that the balance-between-children part of the problem also gets tested. Single-child families still test the other two pains.
- **What to show them (day 0, about 15 minutes, in person or by call):**
  - The existing Expo app. Note: the home screen currently shows only the family name and a list of children, with the text "Activities and weekly insights are coming next." The app has no weekly dashboard yet. For this test, show a static mock of the weekly dashboard (a picture or paper sketch) and say clearly that it is a mock. Building the real dashboard before the test would defeat the purpose of a cheap test.
  - A sample hand-written weekly summary built from an invented week, so they know what they will get back.
- **How they log (days 1 to 7):** concierge style. Each parent sends short messages to the author through whichever messaging app they already use. Each message gives who, what and roughly how long, for example "Me + Mia, read books, 20 min". The author enters these by hand. (Guess: Messenger or Viber will be most common for this group. Ask each parent which one they prefer.)
- **Reminder:** one message a day at about 8:30pm, to match the persona's free window. Don't send any other nudges, so the result reflects real willingness to log.
- **What they get back (day 8):** a hand-written summary of their real week that lists 2 to 3 specific gaps. Each gap must name a child, a domain or type of time, and a number from their own logs. For example: "Leo had 2 one-on-one sessions this week and Mia had 0."

### What to ask (day 8, short call or message)

For each gap in the summary:
1. Is this real? (Yes / No / Not sure)
2. Did you already know it? (Yes / No)
3. Will you do anything differently next week because of it? (If yes, what?)

About the week:
4. On days you didn't log, what got in the way?
5. Roughly how long did each log take you?
6. Would you keep doing this for another month if the summary kept coming? What would make you stop?
7. Did your partner see or add to any of it?

### Decision rule

These thresholds are guesses. The stop threshold is the author's proposal and the others were added around it. Agree on them before the test starts and don't move them afterwards.

| Signal | Proceed | Ambiguous: change one thing and rerun | Stop |
|---|---|---|---|
| Parents who logged on 4 or more of the 7 days | 6 or more of 10 | 4 or 5 of 10 | Fewer than 4 of 10 |
| Gaps marked "real" (of all gaps shown) | 60% or more | 40% to 59% | Under 40% |
| Parents who name a concrete change for next week | 5 or more of 10 | 3 or 4 of 10 | 2 or fewer of 10 |

Stop if the logging row says stop, whatever the other rows say. Proceed only if the logging and "real" rows both say proceed.

### Known biases in this test (so the result isn't over-read)

- **Friendly volunteers.** People from the author's own school and family groups will tend to be kinder and more diligent than strangers. Treat a pass as weaker than it looks.
- **Logging by text is easier than logging in an app.** A pass shows willingness to record, not that the app's logging flow works.
- **A human wrote the summary.** A hand-written summary will probably be better than an early model-generated one. A pass shows the value of a good summary, not that the model can produce one.
- **One week is short.** Novelty keeps people going for a week. Long-term retention isn't measured here.
- **The author also chooses the gaps.** If possible, write the gaps using a fixed rule written down before the test (for example, "any child with zero one-on-one time" or "any domain with zero activities for a child"), so the author's judgment doesn't creep in.

A failed result, on the other hand, is strong evidence. If friendly volunteers using the easiest possible logging method won't log, the app is unlikely to change that.

## 7. Evidence we have versus evidence we are assuming

### Have

- The author's own experience of all three pains: balance between children, uncertainty about development, and uneven load between partners.
- The author's own weekday schedule, used for the persona.
- Access to about 10 volunteer parents through school and family groups. They haven't been contacted yet.

### Assuming (not yet tested)

- Other parents, especially mothers of young children in the Philippines, feel these pains strongly enough to act on them.
- The persona's schedule is typical, particularly that phone time is free after 8:30pm.
- Parents will log activities consistently. This is the riskiest assumption.
- A weekly summary can name gaps that parents recognise as real and didn't already know about.
- Naming a gap leads to a change in behaviour.
- Shared digital calendars are common in the target group and contain the children's activities.
- The five development domains are meaningful to parents.
- Partners will both use a shared record, which is what makes the "uneven load" part of the problem solvable.
- Existing alternatives fall short in the way described in section 4. This is inferred from how they are designed, not from watching people use them.
- Generating the summaries with a model will be cheap enough per family. Plausible, but not calculated.

## 8. What is not yet validated

- **No parent interviews have been conducted.** The test in section 6 has not been run either. Nothing in this document is a finding from another parent.
- **The persona is the author's own lived experience.** It describes one household. It is not a composite of several parents, and nothing here shows how typical it is.
- **The riskiest assumption is untested.** Whether tired parents will log activities is still unknown. The app has since been built, but a working app is not evidence that parents will use it.

## 9. How it would be tested next

The next step is the 10-parent, one-week test exactly as designed in section 6. In short:

1. **Recruit** 10 volunteer parents of children aged 0 to 8 from school and family groups, including some single-child families and several with two or more children.
2. **Day 0:** agree on the thresholds and don't move them afterwards. Show each parent the app and a sample weekly summary clearly labelled as invented.
3. **Days 1 to 7:** parents log by text message, with one reminder a day at about 8:30pm. The author enters the logs by hand.
4. **Day 8:** send each parent a hand-written summary naming 2 to 3 specific gaps from their own logs, then ask the seven questions in section 6.

**Stop threshold: if fewer than 4 of the 10 parents log on 4 or more of the 7 days, stop**, whatever the other results say. Proceed only if at least 6 of 10 log on 4 or more days and at least 60% of the gaps shown are marked "real". These thresholds are guesses, and section 6 has the full decision table.

One detail in section 6 is out of date: it says to show a mock because the app had no weekly dashboard. It has one now, so the mock is no longer needed. Nothing else in the test changes.

## Decisions made

- The persona is the hybrid parent.
- Single-child families are in the target. The balance-between-children pain doesn't apply to them, but the development and load-between-partners pains do.

## Open questions

- Does the other parent need to log for the summary to be trustworthy, or is one parent's view enough for v1?
