# Build the Binventory admin dashboard

You're building **Binventory Admin**, a private, internal dashboard that our team (two people: me and Aviya) uses to run the Binventory business: see every client, help them over support calls, read error logs, and assign or change plans. It is a **separate app in a new GitHub repo**, deployed to **https://admin.binventory.arsystems.dev**. It reads and writes the **same Supabase database** as the customer app.

Plan the work, then build it in small steps, committing as you go. Ask me only when something is genuinely my decision.

## 1. The customer app (context — read it, don't change it)

- Repo: `arsystemsadmin/inventory-management` (branch `main`). Live at https://binventory.arsystems.dev. Inventory, sales and shifts for pop-up clothing stores in Israel (Hebrew + English, prices in shekels).
- **Read its `supabase/migrations/*.sql` before writing any query** — that's the source of truth for tables, triggers, functions and rules. Useful app files: `src/lib/plans.ts` (plans), `src/lib/errors.ts`, `src/lib/error-log.ts`, `src/app/dev/errors/page.tsx` and `src/app/dev/plans/*` (the current temporary dev pages this dashboard replaces), `src/lib/supabase/admin.ts` (how the server key is read on Cloudflare), `wrangler.jsonc`.
- Stack: Next.js 15 App Router, TypeScript, Tailwind v4, shadcn/ui, `@supabase/ssr` + `@supabase/supabase-js`, Zod, deployed on Cloudflare Workers with OpenNext (`@opennextjs/cloudflare`). **Use the same stack** so both apps look and work alike.

### Database (Supabase project ref `xrsnkyispllxwfpxterp`, URL `https://xrsnkyispllxwfpxterp.supabase.co`)

Multi-tenant: every row belongs to a `business_id`. Money is integer **agorot** (`*_cents`, 100 = ₪1). Times are `timestamptz`; show them in **Asia/Jerusalem**.

- `businesses` — id, name, timezone, created_at, **plan** (`base|standard|pro|ultra|test`), **plan_ends_at** (only for `test`).
- `profiles` — id (= auth user id), business_id, full_name, email, role (`owner|employee`, one owner per business), active, default_store_id, created_at.
- `employee_pay` — profile_id, business_id, hourly_rate_cents.
- `stores` — id, business_id, name, type (`popup|permanent`), address, starts_at, ends_at, status (`upcoming|active|closed`), inventory_locked_at/by.
- `store_members` — store_id, profile_id, business_id (which employees work in which store).
- `items` — one row per variation (product = same name in the same store; size + color per row): name, sku, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, variant_image_path, variation_image_path. View `items_with_status` adds `stock_status` (`OUT|CRITICAL|LOW|OK`).
- `sales` — one row per line: item_id, store_id, sold_by, item_name/size/color (snapshot), quantity, unit_price_cents, total_cents, payment_method (`cash|credit|split|other`), cash_cents, credit_cents, other_cents, payment_other (name, e.g. "Bit"), proof_path (private photo), cart_id (lines of one checkout), voided_at, voided_by.
- `inventory_movements` — every stock change: item_id, delta, quantity_after, reason (`initial|restock|edit|sale|void`), sale_id, actor_id.
- `time_entries` — shifts: profile_id, store_id, clock_in, clock_out, hourly_rate_cents_snapshot, note, edited_by.
- `approval_requests` — employees' requests (archive item, edit item, void sale) and the owner's decision.
- `error_log` — every error users hit: created_at, business_id, user_id, user_email, user_role, source (`server|client`), action, path, message, code, details (jsonb), user_agent. **RLS on, no policies**: only the server key can read it.
- Storage: bucket `item-images` (public product photos), bucket `sale-proofs` (**private** payment proofs, path `<business_id>/<store_id>/<uuid>.jpg` → show with short-lived **signed URLs** only).

Rules already enforced by the database (don't fight them):
- Row Level Security on every table for signed-in users. **The dashboard uses the service-role key on the server only**, which bypasses RLS — so the dashboard itself must check that the user is an admin on every page and every action.
- **Plan limits** (migrations 17–18): open stores (status ≠ closed) and active employees per plan — base 1/3, standard 3/10, pro 5/20, ultra and test unlimited. An ended `test` plan (plan_ends_at in the past) counts as **base** limits; clients keep what they have. Triggers raise `PLAN_LIMIT_STORES` / `PLAN_LIMIT_EMPLOYEES`. Function `public.effective_plan(plan, plan_ends_at)`.
- Owners can't change `plan`/`plan_ends_at` (trigger `businesses_plan_guard`); the service role can.
- Stock changes on `items.quantity` are logged automatically to `inventory_movements` by a trigger; the reason comes from the transaction setting `app.movement_reason` (see migration 2 and `public.void_sale`/`private.do_void_sale` in migration 3). With the service role, `auth.uid()` is null, so the customer-facing functions that check the signed-in user (e.g. `public.void_sale`) **won't work** — add admin-only SQL functions instead (section 4).
- Users: `auth.users` + a trigger that creates `profiles`. Owners sign up themselves; employees are created by the owner through the auth admin API with `app_metadata: { business_id, role: "employee" }`. **Never create auth users for our team in this project** — a signup creates a business and owner profile.

Plans and prices (keep in one config file, like `src/lib/plans.ts` in the app): Base ₪199 (1 store, 3 employees), Standard ₪349 (3, 10), Pro ₪599 (5, 20), Ultra ₪999 (unlimited), **Test** ₪0 (internal "setup period", unlimited, always with an end date; clients see "Setup period … until <date>").

## 2. Who can get in

- Put **Cloudflare Access** (Zero Trust, free tier) in front of `admin.binventory.arsystems.dev`, allowing only our two emails (one-time code by email). Give me exact click-by-click setup steps.
- In the app, also **verify the Access JWT** (`Cf-Access-Jwt-Assertion` header against the team's public keys) in middleware and check the email against an `ADMIN_EMAILS` variable (comma-separated). Reject everything else with 404. Don't trust the plain email header alone.
- Show who's signed in in the header. Every change records that email.

## 3. What to build

Desktop-first, also usable on a phone. English UI. Clean, dense, fast — like an internal ops tool.

1. **Overview** — number of clients by plan; monthly total at list price (test = ₪0); tests ending in the next 7 days and tests already ended (needing a plan); clients over their limits; errors in the last 24 h (with the top actions); sales today across all clients; newest clients.
2. **Clients** — searchable, sortable table: business, owner name + email, plan (with test end date / "ended"), open stores x/limit, active staff x/limit, items, sales last 30 days (₪), last activity, created. Filters: plan, test ending/ended, over limit, has errors.
3. **Client page** (tabs):
   - *Overview*: plan + usage, owner, timezone, created, last sale, last error; quick actions.
   - *Stores*: all stores with status, dates, setup lock, members.
   - *Inventory*: products grouped by name with variations (size/color), stock, status, prices; search; photos.
   - *Sales*: filter by store/date/payment; payment badges; open the private **proof** photo (signed URL); cart grouping; voided.
   - *Staff*: owner + employees, active, stores, hourly rate, recent shifts and hours.
   - *Approvals* and *Stock history*.
   - *Errors*: this client's `error_log` rows.
   - *Audit*: everything our team changed for this client.
4. **Plans** — change plan from the client page and the clients table. Choosing **Test** requires an end date (date picker, default +30 days). Warn before downgrading below current usage (they keep data but can't add more). Keep a history of plan changes (audit log).
5. **Logins** — for any user of a client: send a password-reset email (or generate a recovery link to copy if email sending isn't configured — check how the customer app handles password reset first); activate/deactivate (deactivate = `profiles.active=false` + auth ban, like `setEmployeeActive` in `src/app/actions/employees.ts`; activating respects plan limits); change the owner's email (auth + `profiles.email`). Never show or set passwords.
6. **Edit client data** (support fixes) — rename products, change price/cost/alert level, set stock with a reason, void or un-void a sale, fix a shift's times. **Every edit needs a typed reason and a confirmation screen showing before → after**, goes through an admin SQL function or a single transaction, and writes an audit row. Show the client's own "who changed it" as our team where the app supports it.
7. **Error log** — replaces the app's `/dev/errors`: time range (24 h / 7 d / 30 d), filter by client, user, action, text search; group counts by account and action; expand `details` JSON; link each row to the client page.

## 4. Database changes this dashboard owns

Keep them in this repo under `supabase/migrations/` (numbered, idempotent — I run them by hand in the Supabase SQL editor, so also print each one for me to paste):
- `admin_audit_log` — id, created_at, admin_email, action, business_id, target_type, target_id, reason, before jsonb, after jsonb. RLS on with **no policies**; revoke from anon/authenticated.
- Admin SQL functions for edits that need the app's business rules (e.g. `admin_void_sale`, `admin_set_stock(item_id, qty, reason)`, `admin_set_plan`) — `security definer`, `set search_path = ''`, **execute granted only to `service_role`**, each writing its audit row in the same transaction.
- Don't change the customer app's tables or functions. If something there must change, stop and tell me what and why.

## 5. Hosting and settings

- Cloudflare Worker `binventory-admin` via OpenNext, custom domain route `admin.binventory.arsystems.dev` (zone `arsystems.dev` is in the same Cloudflare account), `keep_vars: true`, `nodejs_compat`. Deploy from GitHub with Workers Builds (build `npx opennextjs-cloudflare build`, deploy `npx opennextjs-cloudflare deploy`).
- Settings: `NEXT_PUBLIC_SUPABASE_URL` (build), `SUPABASE_SERVICE_ROLE_KEY` as a **runtime secret on the Worker (not a build variable)**, `ADMIN_EMAILS`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`. Read runtime values the way `src/lib/supabase/admin.ts` does in the app (`process.env`, then the Worker env from `getCloudflareContext`). Give me a checklist of what to set where.
- No page or bundle may ever contain the service key. All data loading in server components / server actions. `robots: noindex` everywhere.
- Use the paid Workers plan setting in mind (pages that scan many rows should paginate and stay light on CPU).

## 6. Working rules

- Commits authored as **robwayne**; no mention of Claude/AI in commit messages, branches or code comments.
- Typecheck and lint before every commit. Test the main flows against a local or staging setup where possible; never run destructive tests against the live database.
- When finished, give me: the URL, setup checklist (Cloudflare Access, Worker settings, SQL to run), and what to remove from the customer app (its `/dev/errors` and `/dev/plans` pages) once this is live.
