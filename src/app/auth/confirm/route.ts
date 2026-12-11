import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

const TYPES: EmailOtpType[] = ["recovery", "email", "signup", "invite", "magiclink", "email_change"];

/**
 * Landing point for token-hash email links (password reset, and one-time
 * links made by the admin dashboard):
 *   /auth/confirm?token_hash=…&type=recovery&next=/reset-password
 * Verifying the token signs the user in (session cookies), then opens `next`.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl.clone();
  const tokenHash = url.searchParams.get("token_hash");
  const rawType = url.searchParams.get("type");
  const next = url.searchParams.get("next");
  const type = TYPES.find((t) => t === rawType);

  // The token never travels further than this request.
  url.search = "";

  if (tokenHash && type) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) {
      // Same-site paths only (no "//evil.com" or absolute URLs).
      const fallback = type === "recovery" ? "/reset-password" : "/app";
      const dest = next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : fallback;
      const target = new URL(dest, url.origin);
      if (target.origin !== url.origin) target.href = new URL(fallback, url.origin).href;
      url.pathname = target.pathname;
      url.search = target.search;
      return NextResponse.redirect(url);
    }
  }
  url.pathname = "/login";
  url.search = "?error=link";
  return NextResponse.redirect(url);
}
