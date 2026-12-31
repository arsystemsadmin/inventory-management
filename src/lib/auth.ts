import "server-only";
import { assertLoaded, loadFailed } from "@/lib/load-error";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";

/** Validated user + profile for this request (deduped per render). */
export const getCurrentProfile = cache(async (): Promise<Profile | null> => {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  // A failed auth/profile load is an error page with retry, not a silent
  // sign-out or an empty app (F-13). No user at all still means signed out.
  if (userError && userError.name !== "AuthSessionMissingError") loadFailed("session", userError);
  if (!user) return null;
  const profileRes = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();
  assertLoaded("profile", profileRes);
  return (profileRes.data as Profile | null) ?? null;
});

export async function requireProfile(): Promise<Profile> {
  const profile = await getCurrentProfile();
  if (!profile || !profile.active) redirect("/auth/signout?reason=inactive");
  return profile;
}

export async function requireOwner(): Promise<Profile> {
  const profile = await requireProfile();
  if (profile.role !== "owner") redirect("/stores");
  return profile;
}

/**
 * Owner profile for a server action, or null for an employee. Actions
 * return a plain in-place "only the owner" message instead of redirecting
 * mid-journey and losing the screen's context (F-05). Pages keep using
 * requireOwner()'s redirect.
 */
export async function ownerProfile(): Promise<Profile | null> {
  const profile = await requireProfile();
  return profile.role === "owner" ? profile : null;
}
