# Test site: wip.binventory.arsystems.dev

The `wip` branch deploys to its own Cloudflare worker (`binventory-wip`) and its
own Supabase project, so nothing there touches real stores. Work is merged to
`main` only once it's approved.

## 1. Database (Supabase test project, once)

1. Open the test project → **SQL Editor** → New query.
2. Paste all of `supabase/wip/setup.sql` → **Run**.
3. New query → paste `supabase/wip/seed.sql` → **Run**.
   The result table shows the logins and the generated password. Save it.
4. Updates: paste all of `supabase/wip/update-20-25.sql` → **Run** (receipts,
   barcodes, invites, closing, card report import, sale changes and refunds).
   Safe to run again.
5. **Authentication → URL Configuration**: set Site URL to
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

## 2. Cloudflare Pages project (once)

Workers & Pages → Create → **Pages** → Connect to Git → `inventory-management`:

| Setting | Value |
|---|---|
| Production branch | `wip` |
| Framework preset | None |
| Build command | `npm run pages:build:wip` |
| Build output directory | `dist` |

After the first deploy, in the Pages project → **Settings**:

- **Runtime → Compatibility flags**: `nodejs_compat` (Production and Preview).
  **Compatibility date**: `2025-09-01`. Then retry the deployment.
- **Variables and secrets**: add **Secret** `SUPABASE_SERVICE_ROLE_KEY` = the test
  project's secret key (never the production one), and plain text
  `PAYMENTS_SIMULATOR` = `1`.
- **Custom domains**: add `wip.binventory.arsystems.dev`.

## 3. Try card payments

1. Sign in as the owner.
2. **Settings → Payment terminals → Open simulator** in a second tab (or phone).
3. Sell an item, pick **Card terminal**. The simulator shows the amount:
   **Approve** → the sale is recorded; **Decline** → nothing is sold.
4. Charge an amount straight in the simulator → it appears in
   **Sales → Unmatched payments** → **Assign** it to items.
5. **Refund** a transaction in the simulator → the sale is voided, stock returns.

## 4. Try the newer features

- **Receipts**: Settings → Receipts → "Built-in slip" (no account needed) or
  Morning (Green Invoice) with an API key from Morning → sell → receipt button.
- **Barcodes**: Inventory → Labels → print. Quick sell → Scan (camera) or a USB
  scanner gun anywhere.
- **Invite link**: Employees → Invite link → open it on a phone, enter a name,
  email, password → lands on Clock in.
- **End of day**: Closing → count the drawer → Close the day → share on WhatsApp.
- **Card report**: Sales → Import card report → upload a CSV/Excel export.
- **Change a sale**: Sales → Change on a sale → Change items (a higher total asks
  you to collect the difference; a lower one goes to the owner when an
  employee does it) or Refund (anyone; items go back to stock, refunds are
  listed in their own section and taken off the cash expected at closing).
