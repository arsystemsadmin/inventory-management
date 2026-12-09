# Test site: wip.binventory.arsystems.dev

The `dev` branch deploys to its own Cloudflare worker (`binventory-wip`) and its
own Supabase project, so nothing there touches real stores. Work is merged to
`main` only once it's approved.

## 1. Database (Supabase test project, once)

1. Open the test project → **SQL Editor** → New query.
2. Paste all of `supabase/wip/setup.sql` → **Run**.
3. New query → paste `supabase/wip/seed.sql` → **Run**.
   The result table shows the logins and the generated password. Save it.
4. **Authentication → URL Configuration**: set Site URL to
   `https://wip.binventory.arsystems.dev` and add it to Redirect URLs.

What the seed creates:

- Owner `internaldev@arsystems.dev` and employee `cashier@binventory.test`
  (same password). Edit the two emails at the top of the seed before running
  if you want different ones.
- Business "AR Systems Test Boutique" on the **Test** plan (60 days).
- **Port Market Pop-up** (live) with ~30 variations, 2 weeks of sales, shifts,
  and the cashier on shift now.
- **Dizengoff Shop** (in setup) with a few basics.
- Simulator card terminals: "Port terminal" and "Dizengoff terminal".
- Two card payments waiting in **Sales → Unmatched payments**.

## 2. Cloudflare worker (once)

Workers & Pages → **Create** → Import a repository → `inventory-management`:

| Setting | Value |
|---|---|
| Project name | `binventory-wip` |
| Production branch | `dev` |
| Build command | `npm run cf:build:wip` |
| Deploy command | `npm run cf:deploy:wip` |

Then on the `binventory-wip` worker → **Settings → Variables and secrets**:

- Add **Secret** `SUPABASE_SERVICE_ROLE_KEY` = the test project's secret key
  (Supabase → Project Settings → API Keys → secret). Never the production one.
- `PAYMENTS_SIMULATOR=1` comes from `wrangler.jsonc` (env `wip`); nothing to add.

The custom domain `wip.binventory.arsystems.dev` is created on first deploy.

## 3. Try card payments

1. Sign in as the owner.
2. **Settings → Payment terminals → Open simulator** in a second tab (or phone).
3. Sell an item, pick **Card terminal**. The simulator shows the amount:
   **Approve** → the sale is recorded; **Decline** → nothing is sold.
4. Charge an amount straight in the simulator → it appears in
   **Sales → Unmatched payments** → **Assign** it to items.
5. **Refund** a transaction in the simulator → the sale is voided, stock returns.
