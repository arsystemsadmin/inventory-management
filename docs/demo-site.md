# Demo site: demo.binventory.arsystems.dev

A public demo for pitches. Someone scans the QR code, taps **I'm the owner**
or **I'm at the counter**, and is inside a working shop. There's no sign-up and no
database. Everything they do stays in their own browser, so visitors never see
each other's changes.

- **QR code to print:** `docs/demo-qr.png` (or `docs/demo-qr.svg` for print
  shops). It opens `https://demo.binventory.arsystems.dev`.
- **Inside the demo:** "Tour" lists the features with a "Show me" button
  each, and "Share this demo" shows a QR on screen for the person across the table.

## What visitors get

- **Start screen (`/try`):** a "Live demo" badge, owner or employee, and Hebrew or
  English. Returning visitors continue where they left off or start over.
- **Sample business:** "Noa's Boutique (demo)" with Dizengoff Shop, a Tel Aviv
  Port pop-up (open now, an employee on shift), an upcoming Sarona market and a
  Jaffa vintage store with racks. It has a month of sales, low-stock items,
  shifts, payroll and approvals waiting.
- **Demo bar:** a purple bar on every screen. It shows "Demo" and has Tour,
  Switch owner/employee and Start over.
- **Sign-in and sign-up pages:** these go to the start screen on the demo site.
- **Not in the demo** (they need a real account): end-of-day closing, card
  report import, changing or refunding a sale, and messages. These screens say so.

## Set up (Cloudflare Pages, once)

Workers & Pages → Create → **Pages** → Connect to Git → `inventory-management`:

| Setting | Value |
|---|---|
| Production branch | `demo` |
| Framework preset | None |
| Build command | `npm run pages:build:demo` |
| Build output directory | `dist` |

After the first deploy, in the Pages project → **Settings**:

- **Runtime → Compatibility flags**: `nodejs_compat` (Production and Preview).
  **Compatibility date**: `2025-09-01`. Then retry the deployment.
- **Custom domains**: add `demo.binventory.arsystems.dev`.
- **No secrets or database keys.** The build leaves the Supabase settings
  empty (`.env.demo`), so the app runs in browser demo mode.

Updating the demo: push the version you want to show to the `demo` branch
(`git push origin <branch>:demo`). Cloudflare builds and deploys it.

Optional: a "Get Binventory" button in the tour. Set
`NEXT_PUBLIC_DEMO_CONTACT_URL` in `.env.demo` (for example a WhatsApp
`https://wa.me/…` link or a contact form) and redeploy.
