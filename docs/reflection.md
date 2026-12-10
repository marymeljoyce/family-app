# Reflection

## What I built

Family Time is a mobile app for parents of young children. They log what the family actually did in a week, and the app names a few specific, non-judgmental opportunities, for example "Mia had 0 min of one-on-one time this week", with an idea and a free slot from the family's own schedule.

Over about four days (23–26 November 2026) I built:

- **The thinking first:** a problem validation document with a persona, the riskiest assumption, and a one-week test with 10 parents; a PRD; and a detailed spec for the AI feature.
- **The data layer:** a Supabase schema with row-level security, parent-managed child profiles, and integrity triggers.
- **The weekly summary:** Postgres computes every statistic, candidate gap and free slot. An Edge Function asks Claude to choose and word two or three of them, checks the answer, and falls back to a rule-based result written entirely in SQL.
- **Activity logging:** a screen with pickers for the kind of time, who was there and how a parent was involved, plus development tags for each child, saved in one transaction.
- **Tests and CI:** the acceptance criteria written as tests before the code (67 Deno tests, plus pgTAP suites for the database), and a GitHub Actions workflow running `npm ci`, type-checks, the tests and `expo-doctor`.

## The hardest technical problem

The hardest problem wasn't the AI feature. It was getting an Android build to work at all.

On 23 November, `npx expo run:android` failed while linking `react-native-screens`' native library for the x86_64 emulator. The log was a wall of `ld.lld: error: undefined symbol: std::__ndk1::…` lines: `operator new`, `__cxa_guard_acquire`, `std::__ndk1::mutex::lock()`. That's the C++ standard library itself going missing. It ended with `Execution failed for task ':react-native-screens:buildCMakeDebug[x86_64]'`, built with NDK 27.1.12297006 on Windows. Everything about that error points at the toolchain: the NDK, CMake, the libc++ setup.

I moved to EAS cloud builds. EAS's build history for the project records 11 Android development builds between 23 November 16:13 and 24 November 13:47 UTC. The first 10 failed, all with the same message: "Unknown error. See logs of the Install dependencies build phase." The 11th succeeded, on commit `fe793a7`. Matching the builds to the git history:

- **4 failed builds** on `36b8f9b`, the commit that added Expo Router, auth and onboarding, before any attempted fix;
- "Regenerate lockfile for clean CI install" and "Add EAS configuration", then **1 failed build**;
- "Rebuild lockfile so npm ci can run", then **3 failed builds**;
- "Sync lockfile and ignore build logs", then **2 failed builds**;
- "Add missing native dependencies" (`fe793a7`), then **the 11th build, which succeeded**.

I was treating the lockfile as the problem and regenerating it, again and again.

What the commit that fixed it shows: 4 packages were missing from `package.json`: `react-native-gesture-handler`, `react-native-reanimated`, `react-native-worklets` and `@react-native/metro-config`. Declaring them added 14 entries to the lockfile: the 4 packages plus 10 they depend on. The next EAS build succeeded.

The rest of this section is inference, not evidence. Claude and I worked it out together while writing this; nothing in the logs or the history proves it:

- **Why nothing failed locally.** The 4 packages were probably already in my local `node_modules`, so imports resolved on my machine. A clean install on EAS, working only from `package.json` and the lockfile, couldn't reproduce that.
- **The local NDK error.** I first guessed it came from the same mismatch between what was installed and what was declared. Later evidence makes that unlikely. On 28 November, a local Gradle build (`:app:assembleDebug` for x86_64) failed the same way, both on the current dependencies and on the exact versions from after `fe793a7`. It was the same 84 `ld.lld` undefined-symbol errors, in `react-native-screens` and `react-native-worklets`. The failing link command doesn't include the C++ runtime at all. So declaring the packages fixed the cloud builds, but not the local one. What's left is an untested hypothesis: my Android SDK and Gradle cache sit under a home folder whose name contains spaces (`C:\Users\Mary Mel Balazo\`), a known source of broken native builds on Windows.

What made the problem hard was that neither error message named a cause. The local error talked about a C++ linker, and the cloud error said "Unknown error".

## The main limitation

The main limitation of this project is that I haven't validated the problem with any parent other than myself. I conducted no parent interviews, and I didn't run the 10-parent test I designed. The persona is my own lived experience, so it describes one household.

That leaves the riskiest assumption untested: whether tired parents will log activities at all. Everything else depends on it, because without logs there is no summary. The tests and CI show that the software does what I specified. They don't show that anyone needs it or would keep using it. `problem-validation.md` (sections 8 and 9) sets out what isn't validated and how I'd test it next.

## What I'd do differently

- **Run the validation test before building.** This is the change that matters most. My own problem validation says the cheapest honest test needs no app: 10 parents texting me their activities for a week. I built the app first anyway. Next time I'd run that test before writing any code, and hold myself to its stop threshold: if fewer than 4 of the 10 parents logged on at least 4 of the 7 days, I wouldn't build it. The engineering is better for having a spec, but the most important question is still unanswered.
- **Reproduce a clean install early.** Deleting `node_modules` and running `npm ci` locally would have shown the problem in minutes, instead of across ten cloud builds over roughly 21 hours. The CI workflow now does exactly that on every push. I'd set it up on the first day, not the last.
- **Make the database testable from the start.** The base tables began as a separate `schema.sql` outside `supabase/migrations/`, with no `supabase/config.toml`. So the pgTAP suites I'd written couldn't run with `supabase test db` until I turned the schema into the first migration, late in the project. I'd structure the schema as migrations from the first commit, and run the database tests as early as the application tests.
- **Measure cost instead of estimating it.** The per-call cost in the spec ($0.03–0.05) is still an estimate. Token counts are logged per run, but I haven't yet run enough real summaries to replace the guess.

## What I learned about AI-assisted development

I built most of this with Claude Code. Some lessons were about the tool, and more were about how I worked with it.

- **Asking before writing paid off.** When I asked for the validation document and PRD, I told it to ask me questions rather than invent answers. It came back with 14 questions: who the persona is, what evidence I had, which alternatives I'd tried. The documents ended up saying "my own experience only; everything else is assumption" instead of presenting a made-up user study as fact. Without that instruction it would have been easy to get a confident, fictional persona.
- **My judgment still decided the product.** The first spec suggested time slots from default windows based on my persona's day. I rejected that: a slot that ignores the family's own schedule is worse than no suggestion. The same happened with padding single-child families to two cards. The AI was good at following a principle through the code, so the change reached the schema, the validator and the tests. But the principle had to come from me.
- **Spec, then tests, then code worked well.** Writing the acceptance criteria as runnable tests before any implementation gave both of us an objective target: go from red to green. It also exposed that tests are code too. One of the first test failures was a bug in a test, not in the implementation.
- **"Done" has to be checked, every time.** The most useful habit was separating what had been run from what had only been written. The database tests were written but never run, and the assistant said so rather than claiming success. It smoke-tested the SQL in an in-memory Postgres and labelled that as a smoke test. It ran the CI steps in a clean copy of the repo before trusting the workflow, and then watched the real run on GitHub.
- **Check numbers in both directions.** When I said the cost was $0.03–0.05 per family per week, the assistant pointed out that the spec said per call. When I wrote this reflection from memory, the EAS history showed 10 failed builds where I remembered more. Facts from logs beat facts from memory, including mine.
- **It's fast, and small slips still get through.** Along the way there was a broken shell command, a file written to the wrong temp folder, and stale generated route types that broke the type-check. None of them were serious, and all were caught, because something always ran afterwards to check. Speed made reviewing more important, not less.
