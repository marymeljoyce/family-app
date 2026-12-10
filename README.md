# Family Time

[![CI](https://github.com/marymeljoyce/family-app/actions/workflows/ci.yml/badge.svg)](https://github.com/marymeljoyce/family-app/actions/workflows/ci.yml)

A mobile app for parents of young children (0–8). Parents log what the family actually did during the week: who was there, what kind of time it was, and which areas of a child's development it touched. Each week the app names two or three specific, non-judgmental "opportunities", for example *"Mia had 0 min of one-on-one time this week"*, with an idea for what to do and a free slot from the family's own schedule.

It's a solo portfolio project, built with React Native (Expo), Supabase (Postgres, auth, row-level security, Edge Functions) and the Anthropic API.

- **Why it exists, and what hasn't been validated yet:** [`docs/problem-validation.md`](docs/problem-validation.md)
- **What v1 is and isn't:** [`docs/PRD.md`](docs/PRD.md)
- **The AI feature in detail:** [`docs/spec.md`](docs/spec.md)
- **What I learned building it:** [`docs/reflection.md`](docs/reflection.md)

## Submission Links

| | |
|---|---|
| Live app | https://family-app-six-topaz.vercel.app |
| Demo recording | https://drive.google.com/file/d/1imYeCZSlv94gZ3OQGGyi0TSFzz5Geb_N/view?usp=sharing |
| Public repo | https://github.com/marymeljoyce/family-app |
| Problem validation | [`docs/problem-validation.md`](docs/problem-validation.md) |
| Product requirements | [`docs/PRD.md`](docs/PRD.md) |
| AI feature spec | [`docs/spec.md`](docs/spec.md) |
| Reflection | [`docs/reflection.md`](docs/reflection.md) |

## What it does

| Screen | What the parent does |
|---|---|
| Onboarding | Creates a family and adds children, or joins a partner's family from an invite. Children have no accounts; their profiles are managed by a parent. |
| Log an activity | Records something that happened: a title, the time, the kind of time (one-on-one, family, personal, work…), who was there, how a parent was involved, and which development areas each child got from it. Can be marked private. |
| This week | Shows a short summary and up to three opportunity cards, each with a suggested activity and, where the family's schedule allows, a suggested time. Each card asks "Is this real?" |
| Times that work for us | The family's usual free windows. These are the only source of suggested times. |
| Invite your partner | Invites a co-parent by email. They join as a parent with exactly the same access. |

**Co-parent invites.** An invite is tied to an email address. The partner signs up or signs in with that address. Once Supabase has confirmed they own it, onboarding offers to join the family, and they become a `parent` member. After that, every existing access rule applies to them, because the rules are based on membership. The app doesn't send email itself; that would need an email provider, or the service-role key. Instead the inviting parent shares a message through the phone's share sheet. The email match is what protects the invite, so the message is safe to forward. Invites expire after 14 days, a family can have at most 5 open, and an account can belong to only one family.

## Architecture

```
 Expo app ──── supabase-js (user's JWT) ────► Postgres + RLS
   │                                            ▲
   │ POST weekly-summary                        │ rpc (same JWT)
   ▼                                            │
 Supabase Edge Function (Deno) ─────────────────┘
   │  statistics only: pseudonymous refs, ages, minutes
   ▼
 Anthropic Messages API (claude-opus-5-5, structured JSON output)
```

- **Postgres does the maths.** `weekly_stats()` computes every number in the summary, finds candidate gaps with fixed rules, and works out free slots from the family's time windows minus planned events. `weekly_opportunities_rules()` turns those candidates into finished cards with no AI at all.
- **The Edge Function** (`supabase/functions/weekly-summary/`) sends the statistics to the model, checks the response, and falls back to the rule-based result if anything goes wrong.
- **The app** renders whichever result it gets, in one shared format. If the Edge Function is unreachable, the app calls the database functions directly.
- **Security:** every request runs as the signed-in parent. Row-level security and `security definer` functions with explicit parent checks control access. The service-role key is never used, in the app or in the function.

```
src/app/                  screens (Expo Router)
src/lib/                  data access, token rendering, logging form logic
supabase/migrations/      the whole schema, in filename order, starting with the base tables
supabase/config.toml      Supabase CLI settings for local development and CI
supabase/functions/       weekly-summary Edge Function and its tests
supabase/tests/           pgTAP database tests
docs/                     problem validation, PRD, spec, reflection, demo script
```

## The AI feature and its design decisions

The model's job is narrow: **choose which of the pre-computed gaps matter most this week, put them in order, and write the words.** Everything else stays deterministic. The full reasoning is in [`docs/spec.md`](docs/spec.md).

1. **The model never writes a number.** Numbers are referenced as placeholders (`{fact:F4}`), which the app fills in from the SQL values. A validator rejects any digit or number word ("four", "twice", "a couple of") outside a placeholder. So "no number in the output disagrees with the input" isn't a hope; the format makes it impossible.
2. **SQL picks the candidates; the model picks among them.** Two kinds of gap are *pinned* and must always appear: a child with no one-on-one time, and a parent with no personal time. Severity is decided in SQL, not by the model.
3. **No names reach Anthropic.** The model sees `C1`, `P2`, children's ages in whole years, and minutes. Names, birthdates, event titles, notes and ids stay in the database. A test checks the actual request body.
4. **Structured output plus a second check.** The response must match a Zod schema (via the API's structured outputs). It is then checked again against the candidates, in a fixed order: count, every pinned gap present, kinds and severities copied correctly, valid slots, valid placeholders, facts used only in their own card, no numbers, tone, and length. Each failure has its own reason code, which is stored with the run.
5. **The fallback is the same feature, not an error state.** No API key, a timeout, a rate limit, a refusal or malformed JSON all lead to the rule-based result from SQL, in the same shape, so parents always see opportunities. The footnote reads "Written with AI…" or "Based on your logged activities".
6. **Only real gaps, never padding.** A quiet week, or a family with one child, can get one card or none. The app never invents a generic suggestion to fill space.
7. **Slots come only from the family's schedule.** There are no built-in "good times". If the family hasn't entered any windows, no time is suggested.
8. **Cost control.** Results are cached by a hash of the statistics. There is a limit of 3 model calls per family per day, and a global daily cap. The estimate is $0.03–0.05 per call; this hasn't been measured yet, and real token counts are logged per run.
9. **Measuring whether it works.** Each card's "Is this real?" answer is stored in `insight_feedback`. That is the PRD's main quality metric, and it can be compared between AI-written and rule-based cards.

## Running it locally

**Prerequisites**
- Node 26, which is what CI uses.
- Android Studio, with an Android SDK, an emulator or device, and the NDK. Builds so far have used NDK 27.1.12297006.
- A Supabase project, either hosted or local with the Supabase CLI and Docker.
- Optional: an Anthropic API key. Without one, the weekly summary uses the rule-based path.

**1. Supabase**

The whole schema is in `supabase/migrations/`, applied in filename order. The base tables come first, in `20261122000000_base_schema.sql`.

For a **hosted project**:

```sh
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push                               # applies every migration in order
npx supabase secrets set ANTHROPIC_API_KEY=<key>   # optional
npx supabase functions deploy weekly-summary
```

If your project already has some of these tables, because you ran the SQL files by hand before they were all migrations, mark those migrations as applied first. Otherwise `db push` will try to create the tables again:

```sh
npx supabase migration repair --status applied 20261122000000   # and each other migration already run
```

For a **local database** (needs Docker):

```sh
npx supabase start      # applies the migrations; prints the local URL and publishable key
npx supabase test db    # runs the pgTAP tests in supabase/tests/
```

**2. Environment**

```sh
cp .env.example .env
```

Fill in `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` from your project's API settings. These values are bundled into the app and are public. Never put the service-role key here.

**3. Install and run**

```sh
npm install          # or: npm ci, to install exactly what package-lock.json records
npx expo run:android
```

The first `expo run:android` compiles the native modules and takes a while. After that, `npm start` and the dev client are enough for JavaScript changes.

**4. Web (optional)**

```sh
npm run build:web     # static single-page app in dist/
npx serve -s dist     # try it locally
```

`vercel.json` deploys `dist/` as a static site: `npm ci`, then `npm run build:web`, with every path rewritten to `index.html`. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in the Vercel project's environment variables. They're inlined at build time.

Web differs from Android in two ways:

- **Session storage.** On Android the Supabase session is encrypted, with the key in the Keystore. Browsers have no equivalent, so `src/lib/largeSecureStore.web.ts` keeps it in `localStorage`, like most web apps. The protection on web is the Content-Security-Policy in `vercel.json`, which allows only the site's own scripts and Supabase connections.
- **Sharing an invite.** Most desktop browsers have no share sheet, so the invite message is copied to the clipboard instead.

Metro picks the `.web.ts` file only for web builds, so Android is unchanged.

## Testing

| Layer | Tool | What it covers | Runs in CI |
|---|---|---|---|
| Validator, Edge Function, token rendering, logging form | Deno tests (82) | Every validation rule and reason code; fallback on no key, timeout, 429, malformed JSON and refusal; rate limits and cache; the request body containing nothing identifying; number formatting; form validation | Yes |
| Live AI path | Deno test, opt-in | The real model names the pinned gaps and passes validation. Costs one API call. | No: `RUN_LIVE_AI=1` |
| Database | pgTAP (`supabase/tests/`) | Statistics, gap rules, week boundaries and timezones, single-child families, slots, private events, access between families, feedback, activity logging, co-parent invites, table privileges | Yes |
| App type-check | `tsc` | Whole app | Yes |
| Project health | `expo-doctor` | Dependency versions and config | Yes |

```sh
npm run typecheck
deno test --config supabase/functions/weekly-summary/deno.json supabase/functions/weekly-summary/ src/lib/
npx supabase start && npx supabase test db   # needs Docker
```

The acceptance criteria were written as tests before the implementation; the spec's section 13 maps each criterion to its tests. CI (`.github/workflows/ci.yml`) runs two jobs on every push and pull request:

- **checks:** `npm ci`, both type-checks, the Deno tests, `expo-doctor` and the web build;
- **database:** starts Postgres with the Supabase CLI, applies every migration from scratch, and runs the pgTAP suites.

## Known limitations

- **No parent interviews yet.** The persona is the author's own experience, and the 10-parent test hasn't been run. The riskiest assumption, whether tired parents will log at all, is untested. See [`docs/problem-validation.md`](docs/problem-validation.md).
- **Invite emails are not sent.** The app has no email provider, so the inviting parent shares the invite message themselves.
- **Co-parents cannot be removed** from a family in the app. An account can also belong to only one family.
- **The Anthropic API key is unset on the live project, so summaries use the rule-based path.** The AI path is built and tested, but the live app doesn't currently call the model.

Smaller gaps:

- **Logged activities can't be edited or deleted** in the app, and there's no list of past activities.
- **Recurring events aren't expanded**, and only the last completed week can be summarised.
- **CI doesn't check route names.** Expo's generated route types are gitignored, so in CI the type-check accepts any route string.
- **The local Android build fails on the development machine (Windows).** `./gradlew :app:assembleDebug` stops linking `react-native-screens` and `react-native-worklets` for x86_64, with undefined libc++ symbols: the link command doesn't include the C++ runtime. It fails identically with the current and the previous Expo versions, so no recent change caused it. EAS cloud builds (Linux) succeed. My untested guess is that it's caused by the Android SDK and Gradle cache living under a Windows user folder with spaces in its name.
- **On web,** the session is kept in `localStorage`, not encrypted the way it is on Android. Inviting a partner copies the message to the clipboard, because desktop browsers have no share sheet. The signed-in web app has only had light manual use, with no automated browser tests.
- **No iOS build** has been attempted.
- **The time-windows and logging screens use typed date and time fields** rather than native pickers.
