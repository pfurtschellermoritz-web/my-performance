# My Performance

**My Performance** is a personal mobile health, training, and adaptive running coach application built with **Expo (React Native)** and **Supabase**.

It brings together daily health metrics synced from an **Amazfit Balance 2** (via the companion Zepp OS app [`my-performance-sync`](https://github.com/pfurtschellermoritz-web/my-performance-sync)), workout history imported from **Strava**, and an adaptive **AI Running Coach** powered by **Google Gemini** with deterministic training safety guardrails.

> **UI Language Note:** The application UI and German coaching prompts are currently written in German (`Europe/Vienna` default timezone), while the repository documentation is provided in English.

---

## Project Goals

- Combine wearable recovery/health data and structured workout history in one privacy-focused, self-hosted backend (Supabase).
- Keep all OAuth tokens, AI API keys, and validated database writes strictly server-side in Supabase Edge Functions.
- Never fabricate missing biometric metrics (such as HRV or Recovery Score) — display unavailable metrics transparently.
- Support adaptive running and marathon preparation where AI suggestions are strictly bounded by deterministic rules and always require user confirmation before modifying an active training plan.

---

## Implemented Features

- **Health & Performance Dashboard (`Today`, `7 Days`, `30 Days`):**
  - Sleep duration, sleep score, sleep stages (deep, REM, light, awake), sleep window, and naps.
  - Heart rate (resting HR, daily average/min/max, sample count) with honest HRV placeholder when unavailable.
  - Daily stress (average, latest, max) and blood oxygen (SpO₂ average, min, latest).
  - Daily activity (steps, calories, and watch-provided targets when present).
  - Training status (`VO₂max`, `Training Load`, and unmodified raw `full_recovery_time_raw` from Zepp OS).
  - Demo mode for viewing sample data without signing in.
- **Amazfit Balance 2 Sync Center:**
  - Independent manual sync status and **"Jetzt synchronisieren"** ("Sync now") action on the Dashboard, decoupled from Strava sync.
  - Optional 30-second live-wait mode ("Auf Uhr warten") that polls Supabase every 3 seconds until a new watch snapshot arrives.
  - 4-step progress indicator, snapshot-ID and timestamp-based detection (supports multiple syncs per day, e.g., morning and evening), 7-group data coverage breakdown (transferred vs. missing vs. technically unsupported HRV), and a >24-hour staleness warning.
- **Strava Integration (Read-Only):**
  - Server-side Strava OAuth 2.0 flow (`read,activity:read` or optional `read,activity:read_all`; write scopes are blocked by design).
  - 12-month backfill and incremental synchronization with automatic server-side token refresh.
  - Activity list with category filters (`All`, `Running`, `Strength / Gym`, `Other`) and daily summaries in `daily_health_metrics`.
- **Adaptive AI Running Coach:**
  - Runner goal profile (`5k`, `10k`, `half_marathon`, `marathon`, `general_fitness`), target date, optional target time, runs per week, experience level, and injury/fatigue notes.
  - Daily recommendations, 7-day plans, and multi-week marathon training blocks with periodization (base, build, peak, recovery, taper, race week).
  - Deterministic planned-vs-actual session matching against Strava activities, manual workout confirmation/undo, and immutable protection for past/locked planned sessions.
  - Baseline-checked fatigue analysis using real Amazfit health metrics (resting HR, sleep, stress, SpO₂, training load) plus subjective complaint checks.
  - Confirmation-required adaptation proposals (`pending` / `accepted` / `rejected` / `expired`) — the AI never silently overwrites an active plan.

### Planned Features (Not Yet Implemented)

- **Scientific Recovery Score:** The Recovery card currently displays an honest placeholder (`IN ARBEIT` / `NOCH NICHT AKTIV`) until enough baseline data and a validated scoring model are added.
- **Dedicated Recovery Detail Tab (`src/app/recovery.tsx`):** Currently a placeholder screen for planned 30-day recovery/HRV trends, sleep stage timelines, and journaling.
- **AI Fitness Assistant Tab (`src/app/assistant.tsx`):** Currently a placeholder screen for a planned conversational chat assistant and daily morning briefings.

---

## Technology Stack

- **Mobile / Frontend:** Expo SDK 58 (`expo-router`), React 19, React Native 0.88, TypeScript 6
- **Backend & Database:** Supabase (PostgreSQL, Row Level Security, Auth, Deno Edge Functions)
- **External Integrations:**
  - Amazfit Balance 2 via [`my-performance-sync`](https://github.com/pfurtschellermoritz-web/my-performance-sync) (Zepp OS 4.0)
  - Strava API v3 (OAuth 2.0, read-only)
  - Google Gemini API (`gemini-3.5-flash-lite` structured JSON responses)

---

## Architecture & Data Flow

```text
Amazfit Balance 2
  └─► Zepp OS Mini Program (my-performance-sync)
        └─► Official Zepp App on iPhone (App-Side Service)
              └─► HTTPS POST ──► Supabase Edge Function (sync-health-snapshot)
                                        │
Strava API ──► Supabase Edge Functions (strava-*) ──────────┼──► PostgreSQL (RLS enabled)
                                                            │         │
Google Gemini API ──► Supabase Edge Functions (running-coach-*) ──────┘         ▼
                                                                   Expo App (my-performance)
```

- **Client Access (`authenticated`):** Reads only the signed-in user's own rows via Supabase Row Level Security (`auth.uid() = user_id`). OAuth tokens (`strava_connections`, `strava_oauth_states`) are completely locked down from client access.
- **Server-Side Logic (`service_role`):** All Strava OAuth/sync operations, AI plan generation, and adaptive plan evaluations execute inside Supabase Edge Functions after explicitly authenticating the caller's Supabase JWT.

---

## Prerequisites

- **Node.js** (LTS recommended) and **npm**
- **Expo Go** (for local development on iOS/Android) or an Expo Development Build
- A **Supabase** project with Auth enabled and the SQL migrations applied (including `daily_health_metrics` from `my-performance-sync` and the three migrations in `supabase/migrations/`)
- Optional for full functionality:
  - A **Strava API Application** (Client ID & Client Secret)
  - A **Google Gemini API Key**
  - An **Amazfit Balance 2** running [`my-performance-sync`](https://github.com/pfurtschellermoritz-web/my-performance-sync)

---

## Installation & Setup

### 1. Clone and install dependencies

```bash
git clone https://github.com/pfurtschellermoritz-web/my-performance.git
cd my-performance
npm install
```

### 2. Configure local client environment variables

Copy `.env.example` to `.env` and fill in your own Supabase project URL and publishable/anon key:

```env
EXPO_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_your_key_here
```

> Never commit `.env` to Git. It is excluded via `.gitignore`.

### 3. Apply Supabase database migrations

Apply the base health metrics migration from [`my-performance-sync`](https://github.com/pfurtschellermoritz-web/my-performance-sync) first (`20261126221000_create_daily_health_metrics.sql`), followed by the migrations in this repository's `supabase/migrations/` directory:
1. `20261127000500_create_strava_integration.sql`
2. `20261127193000_create_running_coach.sql`
3. `20261127201500_create_adaptive_training_plans.sql`

### 4. Configure server-side Supabase Edge Function secrets

Set the following secrets in your Supabase project (all values below are placeholders):

| Secret | Description | Example Placeholder |
| :--- | :--- | :--- |
| `SUPABASE_URL` | Supabase project URL (provided automatically in Edge Functions) | `https://your-project-ref.supabase.co` |
| `SUPABASE_ANON_KEY` | Used for user JWT verification (provided automatically) | `your_supabase_anon_key` |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side admin client key (provided automatically) | `your_supabase_service_role_key` |
| `STRAVA_CLIENT_ID` | Strava OAuth application client ID | `your_strava_client_id` |
| `STRAVA_CLIENT_SECRET` | Strava OAuth application client secret | `your_strava_client_secret` |
| `GEMINI_API_KEY` | Google Gemini API key for the AI Running Coach | `your_gemini_api_key` |

Deploy the Edge Functions in `supabase/functions/` to your Supabase project (`strava-oauth-start`, `strava-oauth-callback`, `strava-sync-activities`, `strava-disconnect`, `running-coach-generate`, `running-coach-evaluate`, `running-coach-session-action`).

### 5. Start the app locally

```bash
npx expo start
```

---

## Notes on Integrations

### Amazfit Balance 2 & Zepp OS
- Health data synchronization is handled by the companion Zepp OS 4.0 Mini Program [`my-performance-sync`](https://github.com/pfurtschellermoritz-web/my-performance-sync).
- The Zepp OS App-Side Service runs inside the **official Zepp App** on your iPhone — not inside `my-performance`. On iOS, briefly open the official Zepp App before triggering a sync on the Balance 2 so iOS wakes the side service from background suspension.
- Once the watch confirms the upload, tap **"Jetzt synchronisieren"** (or use **"Auf Uhr warten"**) in `my-performance` to refresh the Dashboard and safely trigger an adaptive coach evaluation.

### Strava Integration
- Uses read-only scopes (`read,activity:read` or optional `read,activity:read_all`) and validates OAuth return URLs against a strict allowlist (`myperformance://strava-callback` and local/Expo Go `exp://` URLs).
- Auto-sync enforces a 30-minute cooldown to respect Strava API rate limits; manual pull-to-refresh and a full 12-month backfill are available in the Training tab.
- Strava access and refresh tokens are stored exclusively in `public.strava_connections`, which is blocked for `anon` and `authenticated` roles.

### Google Gemini Integration
- Gemini is called exclusively from Supabase Edge Functions (`running-coach-generate`, `running-coach-evaluate`) with strict JSON response schemas and deterministic post-processing (`supabase/functions/_shared/coach-rules.ts`).
- The AI cannot bypass weekly mileage caps, long-run caps, recovery-week rules, or past-session immutability.

---

## Local Verification & Tests

```bash
# TypeScript typecheck
npx tsc --noEmit

# Running Coach & Strava frontend unit tests
node scripts/test-running-coach-frontend.mjs

# Amazfit sync & Dashboard ViewModel unit tests
node scripts/test-amazfit-sync.mjs
```

---

## Known Limitations

- **No HRV from Zepp OS 4.0:** The official Zepp OS API Level 4.0 does not expose HRV (RMSSD). The app displays HRV as technically unavailable rather than estimating it.
- **Manual Watch Sync Required:** Because `my-performance` has no direct Bluetooth connection to the Amazfit Balance 2, watch uploads must be triggered manually on the watch (typically morning and evening).
- **Placeholder Screens & Metrics:** The Recovery Score calculation, the `Recovery` tab, and the `Assistant` tab are currently placeholders and not yet implemented.
- **Default Timezone & Language:** Date boundaries default to `Europe/Vienna`, and UI copy/coaching responses are currently in German.
- **ESLint Config:** ESLint is not pre-configured in this repository; TypeScript typechecking and Node unit tests are used for local verification.

---

## Security & Attribution

- See [SECURITY.md](./SECURITY.md) for security architecture details and vulnerability reporting.
- Based on the [Expo](https://expo.dev) starter template. Licensed under the [MIT License](./LICENSE).
