# Demo script (2–3 minutes)

The point to land: **the app turns a real week into a few specific, kind suggestions, and the numbers come from the family's own data, not from the AI.** The strongest moment is logging one activity and watching a gap disappear.

> **Status at submission:** no Anthropic API key is set on the live project, so the live app shows the rule-based summary ("Based on your logged activities"). The steps and lines below about the AI writing the cards only apply once a key is set. Without one, say: "This is the rule-based version. The AI path is built and tested, but it isn't switched on."

## Before you record

1. **Use demo data only.** Create a demo parent account and a family called "The Rivera family" with two children: Leo (born 2022-06-01) and Mia (born 2024-05-01). Don't record your own children's data.
2. **Log last week's activities** (Monday to Sunday of the most recent full week) with the logging screen:
   - **Work:** Monday 08:00–17:00. Kind: Work. Who: you.
   - **Reading with Leo:** Tuesday 18:00–19:15. Kind: One-on-one. Who: you and Leo. A parent led it, and you led it. Leo: Language.
   - **Park:** Saturday 09:00–12:00. Kind: Family time. Who: you, Leo and Mia. A parent led it. Leo and Mia: Physical.
   - Don't log any personal time for yourself, and no one-on-one time with Mia. Those are the two gaps the demo shows.
3. **Add time windows** on "Times that work for us": Saturday 09:00–12:00 for time with the kids, and Thursday 20:30–21:30 for time for you. Times are only suggested from now until the end of the current week. So record before Thursday evening, or add windows on the days that are still ahead; otherwise the cards will show no time.
4. **Open "This week" once, a few minutes before recording.** The first summary calls the model and takes a few seconds, and opening it now caches the result, so it appears instantly on camera. Then wait at least 60 seconds before recording: the app allows only one AI call per family per minute.
5. **Mind the daily limit.** Rehearsals use it up: there are 3 AI calls per family, per week, per day. To reset before the real take, run `delete from insight_runs where family_id = '<id>';` in the Supabase SQL editor. If you hit the limit anyway, the app shows the rule-based version with the footnote "Based on your logged activities". That's fine to show, and you can mention it as the fallback working.
6. Have the GitHub Actions page for the latest green CI run open in a browser tab.

## Script

| Time | On screen | What to say |
|---|---|---|
| 0:00–0:15 | Home screen | "This is Family Time, an app for parents of young kids. You log what the family actually did, and once a week it suggests a few small things to try, with no judgment. I'm a parent of two, and this is the app I wanted." |
| 0:15–0:50 | Tap **See this week's summary**. Scroll slowly through the summary and the cards. | "Here's last week. It found two things worth a look: Mia had no one-on-one time, and I had no personal time. Each card has a concrete idea and a time taken from the hours we said usually work for us, like Saturday morning for Mia." *(Point at the time line.)* "And each card asks whether it's real. That answer is how I'll measure whether this works." *Tap **Yes, this is real** on Mia's card.* |
| 0:50–1:30 | Tap **Back**, then **Log an activity**. Fill in: "Drawing with Mia", a date in last week (for example last Thursday), 17:30–18:15. Choose **One-on-one**. Under "Who was there?" add **Mia**. Choose **A parent led it**. Under "What did Mia get from it?" tap **Cognitive & creative**. Tap **Save**. | "Logging takes a few taps. What kind of time it was, who was there, whether a parent led it, and what Mia got from it. That's the development side, and it's optional. Say I forgot to log this drawing session last week." |
| 1:30–2:00 | Tap **Done**, then **See this week's summary** again. | "The one-on-one gap for Mia is gone. The app didn't decide that by itself. Every number here is computed in the database from what we logged. The AI's only job is choosing which gaps matter and writing them kindly. It never writes a number: it uses placeholders that the app fills in from the data, so it can't get one wrong." *(Point at the footnote.)* "If the AI is unavailable, the same cards come from fixed rules, so the app always works." |
| 2:00–2:20 | Tap **Times that work for us**. | "Suggested times only come from times the family says work for them. No guessing. If we haven't added any, the app doesn't suggest a time." |
| 2:20–2:45 | Switch to the browser with the green GitHub Actions run. | "Under the hood: React Native and Supabase, with row-level security so families only ever see their own data. No names or birthdates are sent to the AI, only codes and minutes. The acceptance criteria were written as tests before the code, and CI runs them on every push." |
| 2:45–3:00 | Back to the app home screen. | "Next is the real test: ten parents logging for one week, to find out whether tired parents will log at all. Thanks for watching." |

## If something goes wrong on camera

- **The summary spins for a few seconds:** the model is being called. Keep talking through the logging step, or cut it in editing.
- **The cards say "Based on your logged activities"** instead of "Written with AI": the rate limit or a fallback kicked in. Say: "This is the rule-based version. Same data, fixed wording."
- **Mia's card is still there after logging:** check that the date you logged is inside last week, and that Mia is ticked under "Who was there?". The app only summarises the last completed week.
