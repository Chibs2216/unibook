# UniBook: Academic Management

An academic management system for the Institute of Science & Technology (IST) with student, teacher and admin portals, plus an AI study helper (material summaries and a study chat) that runs through Supabase Edge Functions.

## Tech Stack

**Frontend**
- HTML5, CSS3 and vanilla JavaScript (no build step)
- `@supabase/supabase-js` loaded from a CDN

**Backend** (Supabase, project `ubrkrppiscxtoivytujy`)
- Postgres with row level security, RPC functions and triggers
- Supabase Auth with TOTP MFA and backup codes
- Storage (private buckets) and Realtime
- Deno / TypeScript Edge Functions: `admin-users`, `mfa-recovery`, `dispatch-emails`, `summarize-material`, `study-chat`, `grade-prediction`

## Project Structure

```
.
├── index.html            public landing page
├── frontend/
│   ├── index.html        redirect to sign-in
│   ├── pages/            index (sign-in), student, teacher, admin
│   ├── js/               config, auth/, shared/, student/, teacher/, admin/
│   └── style/            tokens, layouts, components, page styles
├── supabase/
│   ├── migrations/       schema, auth helpers, RLS, business logic, storage
│   ├── functions/        Edge Functions
│   └── seed.sql          demo data (disposable environments only)
├── docs/BACKEND.md       backend API and operations notes
├── handover.md           run, deploy and status notes
└── UniBook_Frontend_PRD.md
```

## Getting Started

Prerequisites: a modern browser and Python 3 (or any static file server).

```bash
git clone https://github.com/Chibs2216/Ai-based-Academic-management.git
cd Ai-based-Academic-management
python -m http.server 8080 --bind 127.0.0.1
```

Open `http://127.0.0.1:8080/` for the landing page or `http://127.0.0.1:8080/frontend/pages/index.html` to sign in. `frontend/js/config.js` points at the hosted Supabase project by default. Anyone can sign up from the sign-in page and always starts as a student. The sign-up form has an "I am a" selector (Student, Teacher, Administrator); choosing Teacher or Administrator only records a role request, which an administrator approves or rejects on the Users page of the admin portal. Supabase Auth sign-ups must be enabled in the dashboard, and email confirmation plus a custom SMTP provider are recommended. See [handover.md](handover.md) and [docs/BACKEND.md](docs/BACKEND.md) for setup, deployment and the first admin account.

## Features

- [x] Backend: Supabase schema, RLS, Auth with MFA, storage, realtime, Edge Functions
- [x] Sign-in, password recovery, MFA and onboarding
- [x] Student dashboard, courses, assignments, released grades, hostel roommate finder, chat (needs staging validation)
- [x] Teacher dashboard, grading queue, grade release, announcements
- [x] Attendance and GPA calculations in SQL
- [x] Admin user list, bulk deactivation, MFA reset, hostel report moderation
- [x] AI study helper: summaries and study chat deployed (needs the `AI_API_KEY` secret; not yet tested end to end)
- [x] Teacher course builder, class analytics and bulk grade release (untested in browser)
- [x] Admin course catalog, security logs, system settings and account actions (untested in browser)
- [x] Grade prediction and insights (needs `AI_API_KEY` for advice text)
- AI provider: default is an OpenAI-compatible endpoint via `AI_API_KEY`. Vertex AI provider: set `AI_PROVIDER=vertex` and `GCP_API_KEY` (a Vertex AI express-mode API key; `AI_API_KEY` is reused if `GCP_API_KEY` is unset). Calls go to the global native `generateContent` endpoint with the key in the `x-goog-api-key` header; `AI_MODEL` defaults to `gemini-2.5-flash` (express mode supports only a short model list, e.g. gemini-2.5-flash, gemini-2.5-pro, gemini-2.5-flash-lite). Optional secondary: with no API key, a service account via `GCP_SERVICE_ACCOUNT_JSON` (full JSON key), optional `GCP_PROJECT_ID` and `GCP_LOCATION` (default `us-central1`). The service-account path requires a billing-enabled GCP project with the Vertex AI API enabled and the service account holding the 'Vertex AI User' role. **Model picker:** `study-chat`, `summarize-material` and `grade-prediction` accept an optional `model` body field, strictly validated against the allowlist in `supabase/functions/_shared/llm.ts` (`gemini-2.5-pro`, `gemini-2.5-flash`, `gemini-2.5-flash-lite`; anything else returns 400 `invalid_model`; omitted means `AI_MODEL`, default `gemini-2.5-flash`). Responses include the `model` used. The picker applies to Vertex and the Gemini OpenAI endpoint only. Students choose in the UI; the choice is kept in localStorage. Every call still counts as one quota unit (no per-model weighting, which would need a schema change). The frontend list in `frontend/js/student/state.js` must match the backend allowlist.

## Contributing

Contributions are welcome. Feel free to open an issue or submit a pull request.

## License

This project is licensed under the [MIT License](LICENSE).
