# PaisaPulse

Mobile-first, chat-led expense tracking for a person, household, company, or
team. A user can create multiple entities and can also join entities through
an invite.

## Production setup (Vercel + Supabase)

The browser build needs these two **Vercel** environment variables (Production,
Preview and Development):

- `PAISA_SUPABASE_URL=https://mmljpcwyzoeqsgprvfor.supabase.co`
- `PAISA_SUPABASE_PUBLISHABLE_KEY=<Supabase project's publishable/anon key>`

They are compiled into `dist/config.js` by `npm run build`; a Supabase
publishable key is designed to be public. Do **not** put the `service_role` key
or `GEMINI_API_KEY` in Vercel or any browser file.

Link the CLI to the project and release the backend:

```sh
supabase login
supabase link --project-ref mmljpcwyzoeqsgprvfor
supabase db push
supabase secrets set GEMINI_API_KEY=your_key GEMINI_MODEL=gemini-3.1-flash-lite
supabase functions deploy expense-intake
supabase functions deploy phone-access
```

In Supabase Dashboard → Authentication → URL Configuration, add the final
Vercel URL as the Site URL and an Additional Redirect URL. Before inviting real
people, configure a real SMS provider and enable phone confirmation: the local
SMS settings in `supabase/config.toml` are placeholders and must not be copied
to production.

## Local development and verification

The web app runs locally and on Vercel at https://paisa-circle-ten.vercel.app.
The public homepage (`/`) serves `dist/index.html`. Its sign-in and signup
links open the account flow at `/app.html`.
Phone/password access currently skips phone verification; OTP is a later phase.
The SMS placeholders in the local Supabase configuration must not be pushed to
production. Verified phone ownership, recovery, monitoring and a managed backup
policy remain follow-up work. Browser voice input is included; native
device microphone permissions and contact access still need device testing.

1. Start the local services: `supabase start`.
2. Apply migrations without deleting data: `npm run db:migrate`.
3. Put `GEMINI_API_KEY` in the ignored root `.env`.
4. Start the assistant: `npm run api:dev` (keep it running).
5. Build styles and check scripts: `npm run build`.
6. Serve the browser app: `npm run dev`, then open `http://localhost:3002`.

Browser-safe connection settings are in `dist/config.js`. Gemini secrets belong
only in the Edge Function environment. The UI keeps the original mobile shell;
`workflows.js` implements the connected Activity, Approvals, People and detail
screens. `account.js` handles auth, onboarding and space selection;
`chat-client.js` owns the conversation, receipt attachment and saved drafts.
`ui.css` is generated from the named source stylesheets by the build script.

- `npm test`: creates isolated dummy owner/member/viewer/outsider accounts and
  verifies permissions, approval, idempotency, money ledgers, corrections,
  invitations, private receipt storage, recurring reminders and session refresh.
- `npm run test:intake`: uses a synthetic receipt and the configured Gemini key
  to test short starts, amount corrections, duplicates, past dates and images.
  Requires Pillow in the local Python environment.
- `npm run db:lint`: checks the local Postgres function schema.
- `npm run backup:local`: exports public/auth/storage schemas and data plus the
  local receipt volume into two ignored, owner-readable `backups/` files. Keep
  the database dump and receipt archive together. These contain private data;
  restore into a separate compatible local stack to validate them. A local
  database restore was verified on 6 December 2026 in an isolated temporary
  database: user, expense and storage-object counts matched. The paired receipt
  archive was checked for readability; a full storage-service restore remains
  a separate production recovery exercise.

Tests retain clearly named local fixture spaces for inspection. They do not
send SMS, invite external people, charge accounts, or deploy anything.

## Product model

Each expense belongs to exactly one entity: `personal`, `household`,
`company`, or `team`. Members can record an expense by writing a message or
attaching a receipt; the Gemini intake function extracts the details, but
never assumes who paid. One payer choice confirms a member (out of pocket or
an explicitly labelled advance) or shared funds. These are shared-space
expenses; there is no second allocation question.

- **Personal:** a private daily spending tracker, no approval required once
  the owner records an expense.
- **Household:** shared bills and settlements; members submit and an admin
  approves.
- **Company:** team or department expenses; admins control budgets,
  membership, and approvals.
- **Team:** an event, trip, club, or project ledger with the same shared flow.

Only approved expenses appear in the entity’s daily, weekly, and monthly
reports. The Postgres views `entity_expense_daily`,
`entity_expense_weekly`, and `entity_expense_monthly` provide those totals.

## Backend and database

PaisaPulse uses **Supabase** (Postgres, Auth, Storage, and Edge Functions)
as its backend. Use the Supabase migration and Edge Function for this app.
Run the local project with `supabase start`, then apply
`supabase migration up --local`. `supabase db reset --local` is only for an
intentional clean test: it deletes local users and records. Migrations live in
`supabase/migrations/`. PaisaPulse uses ports 55321
(API), 55322 (Postgres), and 55323 (Studio), avoiding the default ports used
by another local Supabase project.

For local Gemini testing, copy your key into `.env` at the project root. That
file is ignored by Git. Before invoking the Edge Function locally, make the
same values available to Supabase with:

`supabase functions serve expense-intake --env-file .env`

For a deployed function, set the secrets directly with `supabase secrets set
GEMINI_API_KEY=... GEMINI_MODEL=gemini-3.1-flash-lite`; never add them to the
web app or any mobile client.

Authentication currently uses local Supabase phone/password login with session
refresh. Phone OTP/recovery needs a real SMS provider before launch. Row Level Security scopes every
entity-owned table through `entity_members`; members can submit only
complete pending expenses and admins alone can approve them. Audit records,
receipt metadata, settlements, and splits are part of the Postgres schema.
Receipts upload to the private `receipts` bucket. Members open short-lived
signed URLs; receipt links survive corrections. Chat drafts and history are
private to their author within each space and survive refresh.

## Gemini integration

Deploy `supabase/functions/expense-intake` behind the Supabase Edge Function
endpoint and configure its `GEMINI_API_KEY` secret. The default model is
`gemini-3.1-flash-lite`, overridable through `GEMINI_MODEL`. It sends expense
text and optional receipt image as Gemini multimodal input, returning a
strictly structured intake object. Complete entries use one payer confirmation.
Owner/admin submissions auto-approve; member submissions wait for review.
Short starters and amount-only corrections use a deterministic fast path.
The function has per-user throttling, an upstream timeout and response checks.

Chat accepts natural payer replies such as “me”, “Dad paid”, or “shared fund”.
“Actually 900” can correct the last saved expense, with confirmation and a
retained original; “undo” reverses it subject to role checks. Spending questions
use database totals rather than numbers invented by the model. Admins can type
“add 1000 to shared fund” or “give Dad 500 advance”; these actions require an
explicit confirmation and do not transfer money between banks.

Tara is the clearly labelled AI persona. Her original generated portrait and
generation record are documented in [portrait provenance](docs/tara-portrait.md).
Each user has a separate conversation in each space. Database row policies
restrict chat messages and drafts to their author, including against other
space admins. Submitted expense records belong to the shared space. Tara opens
in a dedicated chat view with a back button, without the dashboard navigation.
Home and chat both offer Voice: browser speech recognition where available,
with a MediaRecorder/Gemini fallback for supported browsers. Tap Voice to start
and Stop to finish (45-second limit); review the transcript before sending it.
Audio is not saved in app storage. Browser/provider speech services or Gemini
process it for transcription. A synthetic WAV was tested through transcription,
past-date extraction and database saving; a live microphone was not tested.

Tap the space header, then **Manage this space**, to edit the name, type and
goal, change the budget, manage members/invitations, or view shared funds.
Only owners/admins can edit space details; changes are audited and scoped to
the current space. The database suite includes authorization and retry checks.

## Product flow

Phone entry defaults to +91, with a compact country-code selector and a separate
number field. Pasted international numbers are normalized. One Continue flow
uses the server-only `phone-access` endpoint to sign in or create an account;
an existing account's password is never reset by this flow. The server lookup
is restricted to service role and requests are rate limited. Deploy this
endpoint and migration 024 together when a production release is approved.

Setup has six steps: name, tracking type, space name, goal, optional budget,
and optional invitations. Invite numbers are added individually and can be
removed before creating the space. New-space setup reuses the saved user name.
Setup actions stay outside the scrolling fields area and the layout follows
the visual viewport for keyboard changes. Test real device keyboard behavior
before release. Local checks: `node scripts/test-phone.mjs` and
`node scripts/test-phone-access.mjs`.

1. A family member writes a message or attaches a receipt.
2. Gemini extracts a meaningful expense title, seller, purpose, amount, date and category.
3. The app asks who paid: a member, an advance balance, or shared funds.
4. Owners/admins auto-approve their submissions; members wait for admin review.
5. Approved entries affect reports and the relevant money ledger. An expense
   paid out of pocket can be reimbursed from shared funds. Corrections reverse
   the original and retain its audit trail; retries use an idempotency key.
6. A confirmed weekly/monthly recurrence creates a reminder. Each due expense
   still requires an explicit action; no money is charged automatically.

## Expense meaning and reports

The display title retains the purchase and its purpose (for example, **Return
gifts from Meesho**). The broad category is **Gifts**, the specific purpose is
**Return gifts**, and the seller is **Meesho**. Seller, purpose, notes and receipt
items are saved in `expenses.intake_suggestions`; the existing `merchant`
column continues to hold the display title for compatibility. These details
are visible in the expense view. Activity supports grouping by category,
purpose or seller, and searching across those fields.

The category catalog is shared between intake and the correction UI at
`supabase/functions/_shared/expense-categories.json`. The short intake
instruction lives in `supabase/functions/expense-intake/prompt.ts`; changing
space details, drafts, recent history and the current user's private conversation
are supplied as data. Receipt item lists are omitted from historical context to
keep requests compact.

Gemini defaults to `gemini-3.1-flash-lite`. Temporary availability failures use
`GEMINI_FALLBACK_MODEL` (default `gemini-3.5-flash-lite`) with a bounded retry;
set it to `none` to disable fallback. Secrets remain server-side. Migration
025 adds tenant-scoped purpose/seller totals; 026 makes purpose/seller corrections
audited and idempotent; 027 adds item-level category reporting for mixed receipts.
The original receipt stays one expense. Category shares include proportional
bill-wide adjustments and reconcile exactly to the paid amount in minor units.
HSN, quantity, rate, extended item total, receipt number and payment method are
retained when readable. The original upload remains private and unchanged;
larger images use a smaller OCR copy. Release the intake function, migrations and frontend
together after approval.

`npm run test:inputs` generates synthetic receipt fixtures and exercises real
Gemini extraction plus local database persistence. It is restricted to the
local API and paces requests to reduce provider rate limits. Detailed synthetic
results are written to ignored `backups/input-matrix-review.json`. The existing
`npm test` checks approvals, money ledgers, corrections, receipts and isolation.

The December 7 local review passed 59 representative input checks across
iterations, six image/audio format checks, 51 finance/isolation checks and seven
context-correction checks. Inputs include purpose/seller preservation, UPI notes,
budget/advance follow-ups, missing amounts, corrections, mixed Hindi/English,
multiple purchases, dates, foreign currency handling, itemised supermarket bills
and invalid requests. Gemini service errors required retries in some cases.
Receipt/media fixtures are synthetic; physical microphone and camera capture
remain device checks. Additional commands: `node scripts/test-expense-context.mjs`
and `node scripts/test-intake-media.mjs` (media fixtures require Pillow, ffmpeg
and macOS `say` when no WAV fixture already exists).
`node scripts/test-receipt-parts.mjs` checks JS/SQL rounding parity, mixed-basket
totals, incomplete item amounts and corrections. Supplied real receipt data and
its review scripts stay in ignored `backups/`, outside Git and deployment uploads.

The distinction between broad categories and contextual purposes follows the
patterns documented by [Monarch](https://help.monarch.com/hc/en-us/articles/4409690120596-Organizing-Transactions-with-Tags)
and [Copilot](https://help.copilot.money/en/articles/9554367-tags-vs-categories).
In PaisaPulse, this lets a user see all Gifts spending or just Return gifts
across multiple sellers, without losing the original purchase meaning.

## SaaS hardening for the next iteration

Before publishing: configure real phone verification and recovery, production
origins/keys, hosting, monitoring, managed database and receipt backups, privacy
and retention rules. Standard equal-share debt splitting is not implemented;
the current settle-up model reimburses approved out-of-pocket household costs.
Funds, advances and reimbursement buttons record events; they never execute bank
transfers. Notifications/SMS delivery and native contact access remain separate
integrations. Test voice permissions on target Android/iOS devices before release.
