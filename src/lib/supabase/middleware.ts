import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { supabaseConfigured } from "./config";
import { LANG_COOKIE, pickLang } from "@/i18n/settings";

const AUTH_PATHS = ["/login", "/signup"];

const STATIC_PUBLIC = ["/", "/privacy", "/terms"];

/**
 * Public pages are prerendered per language at /en/… and /he/… (BIN-12).
 * Rewrite the clean URL to the visitor's language (cookie first, then
 * Accept-Language) so first paint keeps the saved language and the HTML
 * can be served from cache. The browser URL never changes.
 */
function rewritePublic(request: NextRequest): NextResponse | null {
  const path = request.nextUrl.pathname;
  if (!STATIC_PUBLIC.includes(path)) return null;
  const lang = pickLang(request.cookies.get(LANG_COOKIE)?.value, request.headers.get("accept-language"));
  const url = request.nextUrl.clone();
  url.pathname = `/${lang}${path === "/" ? "" : path}`;
  return NextResponse.rewrite(url);
}

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const path = request.nextUrl.pathname;
  const isAuthPage = AUTH_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
  // /auth/callback and /auth/confirm must be reachable before a session exists (email links).
  // /reset-password checks the session itself and explains an expired link.
  // Payment providers call /api/payments/... with their own signatures (no user session).
  const isPublic = isAuthPage || path === "/" || path === "/auth/callback" || path === "/auth/confirm"
    // Legal pages must be readable before signing up (linked from auth + footer).
    || path === "/privacy" || path === "/terms"
    || path === "/reset-password" || path.startsWith("/api/payments/")
    // Receipt slips (/r/…) and employee invites (/join/…) open without signing in.
    || path.startsWith("/r/") || path.startsWith("/join/");

  // Demo mode (no backend configured): auth happens in the browser.
  if (!supabaseConfigured) return rewritePublic(request) ?? response;

  // Public page and no Supabase session cookie: there is no user to find,
  // so skip the Auth round-trip entirely (BIN-12). With a session cookie
  // present we still validate it below, including the signed-in redirects
  // from "/" and the auth pages.
  const hasSessionCookie = request.cookies.getAll().some(
    (c) => c.name.startsWith("sb-") && c.name.includes("auth-token"),
  );
  if (isPublic && !hasSessionCookie) return rewritePublic(request) ?? response;

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // getUser() validates the JWT with Supabase Auth (don't trust getSession() here).
  const { data: { user } } = await supabase.auth.getUser();
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", path);
    return NextResponse.redirect(url);
  }
  // Signed in: skip the landing page and go straight into the app
  // (/app sends owners to the dashboard, employees to their stores).
  if (user && path === "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/app";
    url.search = "";
    return NextResponse.redirect(url);
  }
  if (user && isAuthPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/app";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return rewritePublic(request) ?? response;
}
