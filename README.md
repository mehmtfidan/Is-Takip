# Fyndelis

**Find Your Next.** Fyndelis is an email-first application tracker. It helps you organize applications and follow hiring updates from Gmail without applying on your behalf.

## Current features

- Invite-only Google sign-in and user-isolated application records.
- Optional Gmail connection with read-only `gmail.readonly` access.
- Manual Gmail scans for 30, 90, 180, or 365 days. The scanner searches for application-related signals; it does **not** import the entire mailbox.
- Application records created automatically only when an email clearly confirms that an application was submitted or received. Ambiguous messages never create an application by themselves.
- Company and position inference from message content, plus matching by company/position and Gmail thread.
- Email classification for application confirmations, application/CV views, CV downloads, document requests, interviews, offers, and rejections.
- A review queue for uncertain matches. Messages can be linked to an existing application or dismissed.
- Gmail message links from email, review, and activity views.
- A dashboard with total applications, unique applications with a response/development, response rate, interviews, and applications still in progress.
- Searchable and filterable application records, a dated stage history, and recent email developments.
- Account deletion and Gmail disconnect controls.

## How Gmail data is handled

The scanner fetches full message content temporarily to classify the email and infer company or position. The full body is **not stored**. Fyndelis keeps the fields needed for tracking, such as sender, subject, Gmail identifiers, a short Gmail snippet, inferred company/position, and classification evidence.

When a candidate email is encountered again, the scanner can fill missing company/position or classification metadata from the freshly fetched content. It does not replace an already-known company or position, and email suggestions do not change an application's saved status by themselves.

The dashboard counts a response once per application. A linked classified development or a progressed application stage counts; an application-submission confirmation alone does not count as an employer response. Activity history includes every recorded application-stage event and the latest 100 classified email developments. The email list contains all synchronized candidate messages, with pagination.

**Coverage limitation:** Gmail scans are restricted to the selected date range and application-related search signals. They are not a complete Gmail archive or a guarantee that every mailbox message will appear. Periodic/background sync and notifications are not currently available.

## Screens

- **Overview:** application and response metrics, recent applications, and recent stage/email activity.
- **Applications:** searchable and status-filtered records, manual editing, and deletion. Lists are paginated.
- **Emails:** synchronized candidate messages and a separate matching-review view. Both lists are paginated; rows show inferred company/position when available and can link to Gmail.
- **Activities:** application stage history and classified email developments, filterable by stage or email. Email suggestions are shown separately from the saved application status.
- **Connections:** Gmail connection status, last successful sync, rescan, reauthorization, disconnect, and account deletion.

The web navigation and lists adapt to mobile layouts. The mobile navigation is horizontally scrollable, and long lists are split into pages.

## Technology

- React, TypeScript, Vite, and CSS in `apps/web`.
- Hono on Cloudflare Workers in `apps/api`.
- Cloudflare D1 for users, sessions, applications, email metadata, sync state, and application events.
- Vitest and Testing Library for frontend and Worker tests.

## Requirements

- Node.js `>=22.12.0`
- npm `>=10`

## Local setup

Install dependencies from the repository root:

```powershell
npm install
Copy-Item .env.example .env.local
```

Create `apps/api/.dev.vars` for local Worker secrets. Do not commit this file. Configure the required Google OAuth values, `SESSION_SECRET`, `DEV_ALLOWED_EMAILS`, and `APP_URL` locally. Keep OAuth client secrets and session secrets in Cloudflare Worker secrets in deployed environments; never put them in browser storage, logs, or the repository. OAuth callback URLs and `APP_URL` must use HTTPS outside local development.

Start the web app and local Worker in separate terminals:

```powershell
npm run dev:frontend
npm run dev:api
```

The frontend proxies `/api` requests to the local Worker at `127.0.0.1:8787`. The local Worker uses Wrangler's local D1 database. `/health` performs a read-only database connectivity check.

## Validation

Run the repository checks from the root:

```powershell
npm run lint
npm run test:frontend
npm run test:worker
npm run build
```

## Test deployment

The isolated test Worker uses `apps/api/wrangler.test.toml` and the test D1 database. After building the web app, it can be deployed with Wrangler from `apps/api`:

```powershell
wrangler deploy --config wrangler.test.toml
```

Test endpoint: <https://iskanka-api-test.mehmetfidan2090.workers.dev>

This config is for testing only; it is not a production deployment configuration. Production requires separately provisioned Cloudflare resources, OAuth callback configuration, and Worker secrets. Do not deploy the test configuration as production.
