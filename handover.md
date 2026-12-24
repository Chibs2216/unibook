# UniBook Project Handover

Reviewed 2 December 2026

UniBook is an academic portal for the Institute of Science & Technology (IST). It has a public landing page and separate student, teacher, and administrator portals. The frontend uses plain HTML, CSS, and JavaScript. Supabase provides Postgres, Auth, Storage, Realtime, and TypeScript Edge Functions (four deployed, one more in source).

## Run the frontend locally

From the project root, start a static server with Python 3. On Windows, use `py` in place of `python` if that is how Python is installed.

```sh
python -m http.server 8080 --bind 127.0.0.1
```

| Local URL | Entry point |
| --- | --- |
| `http://127.0.0.1:8080/` | IST landing page |
| `http://127.0.0.1:8080/frontend/` | Redirect to sign-in |
| `http://127.0.0.1:8080/frontend/pages/index.html` | Sign-in, account recovery, MFA, and onboarding |
| `/frontend/pages/student.html`, `/frontend/pages/teacher.html`, `/frontend/pages/admin.html` | Role-specific portals on the same local origin |

The frontend runs directly from the source files with no build step. The portal pages load `@supabase/supabase-js` 2.119.0 from jsDelivr. [Frontend config](frontend/js/config.js) points at the hosted Supabase project `ubrkrppiscxtoivytujy` by default, so signing in through localhost still uses that project's Auth and data. For an isolated environment, set `supabaseUrl` and `supabaseKey` to your local or staging project URL and browser-safe key. Keep privileged keys in the Edge Function environment.

## Code map

| Path | Responsibility |
| --- | --- |
| [`index.html`](index.html) and [`frontend/index.html`](frontend/index.html) | Public landing page and portal redirect |
| [`frontend/pages/`](frontend/pages/) | Sign-in and portal page markup, stylesheet references, and script load order |
| [`frontend/js/auth/auth.js`](frontend/js/auth/auth.js) | Active sign-in, MFA challenge and recovery, password reset, and onboarding handlers. The sign-in page has a self-sign-up step with an "I am a" selector; Teacher or Administrator is sent only as `requested_role` user metadata and everyone starts as a student until an administrator approves the request. |
| [`frontend/js/shared/`](frontend/js/shared/) | Role guard, navigation, reusable UI, notifications, account settings, and charts. `registerPages` and `registerActions` connect markup to page loaders and event handlers. |
| [`frontend/js/student/`](frontend/js/student/), [`frontend/js/teacher/`](frontend/js/teacher/), [`frontend/js/admin/`](frontend/js/admin/) | Portal-specific data access, rendering, and actions |
| [`frontend/style/`](frontend/style/) | Theme tokens, shared layouts and components, and page-specific styles. See the [stylesheet guide](frontend/style/README.md) for the cascade. |
| [`supabase/migrations/`](supabase/migrations/) | Database schema, auth triggers, row-level security (RLS), business rules, RPCs, storage policies, Realtime publication, and grants |
| [`supabase/functions/`](supabase/functions/) | Privileged account administration, MFA recovery, queued email delivery, and AI material summaries and study chat |
| [`supabase/seed.sql`](supabase/seed.sql) | Demo users, courses, and activity with fixed IDs and a shared test password. Load it into a disposable environment. |

## What the portals do today

| Area | Connected to the backend | Remaining frontend work |
| --- | --- | --- |
| Student | Dashboard, enrolled courses, materials, assignment submission, released grades, hostel listings and matching, connection requests, and chat | Validate these workflows with staging data and signed-in test accounts. |
| Teacher | Dashboard, grading queue, individual grade release, and announcements | Course builder edits exist only in the page and disappear on reload. Class analytics has a screen with no data loader. Bulk grade return currently displays an instruction to release grades individually. |
| Admin | Total user count, user list and filtering, bulk deactivation, MFA reset, and hostel report moderation | The catalog uses sample entries and page-only edits. The remaining dashboard cards, security logs, and system settings need backend integration. Account creation, role changes, and admin-initiated password reset exist in `admin-users` and still need UI actions. |
| Analytics and AI | SQL calculates GPA, attendance summaries, and roommate compatibility. The schema includes `material_summaries`. The `summarize-material` function is deployed and `study-chat` exists in source. | `study-chat`, `summarize-material` and `grade-prediction` are deployed, with per-user hourly rate limits (`ai_usage`) and `grade_insights()` for projections. The `AI_API_KEY` secret must be set (optional `AI_BASE_URL`, `AI_MODEL`; any OpenAI-compatible provider, default Gemini `gemini-2.5-flash`; shared code in `supabase/functions/_shared/llm.ts`; default hourly limits are 15 summaries, 20 chat messages, 4 advice requests); none of the AI paths have been run against the live API or in a browser. |

## Backend, access, and deployment

- **Auth and permissions.** After password sign-in, `get_my_account` returns role, account status, MFA state, and onboarding status. The browser uses that result to route users. Postgres RLS, grants, and write guards enforce access to data. Grades become visible to students after release. Hostel contact details and chat require an accepted connection. [Auth guard](frontend/js/shared/auth-guard.js) · [RLS policies](supabase/migrations/20261107193526_rls_policies.sql)
- **Account provisioning.** Create the first real admin using the Dashboard and profile update described in the backend guide. Self-service sign-up is approval-based: the sign-in page has an "I am a" selector (Student, Teacher, Administrator) and sends `full_name` plus, for Teacher or Administrator only, a `requested_role` user-metadata value (never a field named role). `handle_new_user` copies `requested_role` into `profiles.requested_role` only when it is exactly `teacher` or `admin` and notifies active admins; admins approve (existing `admin-users` `set_role` action, MFA-satisfied admin required, then requested_role is cleared) or reject (clear only) from the admin Users page, which has a Requested badge, a role-request filter and a dashboard Role requests card. Migration: `supabase/migrations/20261214010000_role_requests.sql`. The database takes the initial role from server-managed `raw_app_meta_data` (never user-editable metadata) and defaults to student, and a profile guard trigger blocks non-admins from changing their own role, so everyone who signs up is a student until approved; `guard_profile_update` also blocks non-admins from changing `requested_role`. Supabase Auth sign-ups must be ENABLED in the dashboard (Authentication > Sign In / Providers); email confirmation and a custom SMTP provider are recommended. New students land on the existing onboarding step at first sign-in. Verify TOTP and the `require_mfa` setting independently. The migration defaults `require_mfa` to `false`. [Backend guide](docs/BACKEND.md) · [Auth helpers](supabase/migrations/20261107193347_auth_helpers.sql)
- **Migrations and environments.** This snapshot contains eight migration files and no Supabase CLI project config. For local backend work, initialize the config with `supabase init`, then start the local stack with `supabase start` using a supported container runtime. Confirm the migration sequence on a clean local or staging database before applying changes to a hosted project. In particular, `20261107195850_revoke_rls_auto_enable.sql` assumes the target already provides `public.rls_auto_enable()`. The hosted project has all eight migrations applied; `policy_tuning` is recorded as version `20261213140731` (the repo file is renamed to match). `20261213030000_ai_usage_and_grade_insights.sql` is also applied. Six Edge Functions are deployed: `admin-users`, `mfa-recovery`, `dispatch-emails`, `summarize-material`, `study-chat`, `grade-prediction`. [Supabase local development](https://supabase.com/docs/guides/local-development) · [Backend guide](docs/BACKEND.md)
- **Storage and Realtime.** `course-materials` and `submissions` are private buckets. The UI uses signed URLs for downloads. Storage policies rely on paths beginning with the course ID for materials and the assignment ID and student ID for submissions. Realtime is configured for `notifications`, `hostel_connections`, and `hostel_messages`. [Storage and Realtime migration](supabase/migrations/20261107194009_storage_realtime.sql)
- **Edge Functions.** `admin-users` handles privileged account operations, `mfa-recovery` generates and redeems backup codes, `dispatch-emails` processes the `email_outbox` via Resend, `summarize-material` generates AI summaries, and `study-chat` answers study questions and `grade-prediction` returns projections with optional advice. The AI functions need an `AI_API_KEY` secret (optional `AI_BASE_URL` and `AI_MODEL`; the old `ANTHROPIC_API_KEY` is only a fallback). The code uses the Supabase-provided `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` across the functions. Email delivery also requires `RESEND_API_KEY`, `EMAIL_FROM`, and a scheduler to invoke `dispatch-emails`. Recover the deployed function settings and scheduler details from the project owner or Dashboard. [Function source](supabase/functions/) · [Supabase deployment guide](https://supabase.com/docs/guides/functions/deploy) · [Supabase function environment variables](https://supabase.com/docs/guides/functions/secrets)
- **Vertex AI (optional).** Vertex AI provider: set `AI_PROVIDER=vertex` and `GCP_API_KEY` (a Vertex AI express-mode API key; `AI_API_KEY` is reused if `GCP_API_KEY` is unset). Calls go to the global native `generateContent` endpoint with the key in the `x-goog-api-key` header; `AI_MODEL` defaults to `gemini-2.5-flash` (express mode supports only a short model list, e.g. gemini-2.5-flash, gemini-2.5-pro, gemini-2.5-flash-lite). Optional secondary: with no API key, a service account via `GCP_SERVICE_ACCOUNT_JSON` (full JSON key), optional `GCP_PROJECT_ID` and `GCP_LOCATION` (default `us-central1`). The service-account path requires a billing-enabled GCP project with the Vertex AI API enabled and the service account holding the 'Vertex AI User' role. Implemented in `supabase/functions/_shared/llm.ts`; not yet tested against a real project. **Model picker:** `study-chat`, `summarize-material` and `grade-prediction` accept an optional `model` body field, strictly validated against the allowlist in `supabase/functions/_shared/llm.ts` (`gemini-2.5-pro`, `gemini-2.5-flash`, `gemini-2.5-flash-lite`; anything else returns 400 `invalid_model`; omitted means `AI_MODEL`, default `gemini-2.5-flash`). Responses include the `model` used. The picker applies to Vertex and the Gemini OpenAI endpoint only. Students choose in the UI; the choice is kept in localStorage. Every call still counts as one quota unit (no per-model weighting, which would need a schema change). The frontend list in `frontend/js/student/state.js` must match the backend allowlist.
- **Static hosting and Auth callbacks.** Publish the root `index.html` together with the `frontend/` directory and preserve their relative paths. Set the intended Supabase Auth Site URL and allow the exact login callback path for each environment. The login code uses the current sign-in page URL for password reset. [Login handlers](frontend/js/auth/auth.js) · [Supabase redirect URL guide](https://supabase.com/docs/guides/auth/redirect-urls)

## Release checks

1. Confirm who owns the hosting, Supabase, and GitHub accounts, and record the live site URL and backup or restore process. This copy has no Git metadata or hosting/CI configuration. The older [README](README.md) records a GitHub clone URL.
2. Verify the deployed migration history, sign-up setting (must be enabled for student self-registration), email confirmation and SMTP, MFA policy, and first admin account. Confirm redirect URLs and test password recovery and onboarding with staging accounts.
3. Sign in as each role and check portal routing. Confirm that an inactive account is blocked and that a student cannot access another student's submission or an unenrolled course.
4. Submit an assignment with an attachment as a student, grade it as the assigned teacher, and confirm that the grade appears for the student only after release. Check that the student receives the notification and authorized users can open course materials and submission attachments.
5. Verify hostel requests, contact visibility after acceptance, live chat and notifications, and moderator resolution. If email delivery is enabled, check that a staging message moves through `email_outbox` and reaches the intended inbox.

For empty portal lists or failed writes, start with the browser Network panel, account role and MFA state, applicable RLS policies, and the project configured in `config.js`. For an upload failure, check the bucket, path, file type, and size. For an email failure, check the scheduler, function logs, and `email_outbox.last_error`.

## Verification and references

For this handover, all six HTML entry points and their local HTML references returned HTTP 200. `node --check` passed on all 26 JavaScript files at review time (since then the unused `login.js` mock was removed), and `deno check` passed on all three Edge Functions. Database tests run with `npm install` and `npm test`: they load the real migrations and `seed.sql` into an in-memory Postgres (PGlite) and check permissions, attendance, enrollment and grading. The Storage, Realtime and email-schedule migrations are not covered. Signed-in flows and hosted deployment state still require verification in an authorized environment.

- [Backend API and operations notes](docs/BACKEND.md)
- [Frontend product requirements](UniBook_Frontend_PRD.md)
- [Historical frontend walkthrough](code_explanation.md), which still describes the earlier mock login and data paths
- [Report tables and figures](report-assets/)
