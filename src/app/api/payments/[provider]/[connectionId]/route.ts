import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { handleProviderWebhook } from "@/lib/payments/process";
import { logError } from "@/lib/error-log";

/**
 * Webhook address a payment provider calls with payments, declines and refunds:
 *   POST /api/payments/<provider>/<connection id>
 * Each business's connection has its own address and secret.
 */
export async function POST(request: Request, { params }: { params: Promise<{ provider: string; connectionId: string }> }) {
  const { provider, connectionId } = await params;
  const admin = await createAdminClient();
  if (!admin) return NextResponse.json({ error: "Not configured" }, { status: 503 });
  const raw = await request.text();
  if (raw.length > 100_000) return NextResponse.json({ error: "Too large" }, { status: 413 });
  try {
    const res = await handleProviderWebhook(admin, provider, connectionId, raw, request.headers);
    if (res.status >= 400) {
      void logError({ action: `payments-webhook-${provider}`, message: String((res.body as { error?: string }).error), code: String(res.status) });
    }
    return NextResponse.json(res.body, { status: res.status });
  } catch (e) {
    void logError({ action: `payments-webhook-${provider}`, message: e instanceof Error ? e.message : String(e) });
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
