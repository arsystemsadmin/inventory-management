# Card terminal providers: what to ask for

Binventory talks to terminals through one adapter per provider
(`src/lib/payments/providers.ts`). The Simulator adapter is the reference.
To add a provider we need the answers below. Ask each provider for the same list.

## Questions for Nayax, Tranzila and Grow (Bit)

1. **Developer docs and a sandbox.** API docs, a test merchant account and,
   if possible, a test terminal or a terminal emulator.
2. **Sending an amount to a terminal** ("cloud / semi-integrated" payment):
   can our server push a charge for a specific amount to a specific device,
   and how is the device identified (serial, terminal ID)?
3. **Result notifications (webhooks)**: do they call our URL when a payment is
   approved, declined, cancelled on the device, or refunded? Which fields
   (transaction ID, amount, currency, card brand, last 4, terminal ID, our
   reference)? Can we pass our own reference (request ID) and get it back?
4. **Payments made directly on the terminal** (not started by us): do those
   send a webhook too? (They go to our Unmatched inbox.)
5. **Security**: how are webhooks signed (HMAC header, shared secret, IP list,
   mutual TLS)? Can the secret be per merchant?
6. **Refunds**: full and partial; do they send a separate refund event linked
   to the original transaction?
7. **Retries and duplicates**: will they retry on failure, and is the
   transaction ID stable across retries?
8. **Multi-merchant**: we serve many businesses. Is there a partner/ISV
   program, and does each business connect its own account (API key,
   terminal IDs) or do we onboard them?
9. **Timeouts**: how long does a pending charge stay on the device before it
   expires? Can we cancel it from our side?
10. **Fees and contracts** for the partner integration, and Israeli-specific
    requirements (Shva, invoices/receipts, EMV certification).

## Per provider

- **Nayax** — ask about the cloud POS / "VPOS / Nayax Core" API for sending
  amounts to VPOS Touch / Onyx devices, and DCS/webhook notifications.
- **Tranzila** — ask about the terminal ("EMV / Tranzila Pin Pad") cloud API,
  the notify URL for transactions, and the token/terminal-name model.
- **Grow (formerly Meshulam) / Bit** — ask about payment requests to a phone
  (Bit) or their terminals, and the server-to-server notify URL.

## Webhook URL to give them

Each connection has its own URL and secret, shown in
**Settings → Payment terminals** once the provider is connected:

    https://<site>/api/payments/<provider>/<connection-id>
