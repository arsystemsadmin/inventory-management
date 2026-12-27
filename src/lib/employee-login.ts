/**
 * Employee login without email: the owner creates the employee, the app
 * generates a username (name.business) and a one-time 6-digit code. The
 * employee signs in with username + code, then sets their own PIN; later
 * logins are username + PIN. Under the hood it's a normal Supabase account
 * with a synthetic email, so RLS and sessions work unchanged.
 */
export const employeeEmail = (username: string) => `${username}@users.binventory.dev`;

/** Code/PIN -> the account password. Server-only pepper via env when set. */
export function employeePassword(secret: string) {
  const pepper = process.env.EMPLOYEE_LOGIN_PEPPER ?? "binventory-employee-login";
  return `${secret}:${pepper}`;
}

/** "Dana Levi" + "Shlosh Market" -> "dana.shloshmarket" (latin letters/digits). */
export function usernameBase(fullName: string, businessName: string) {
  const slug = (s: string) => s.toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");
  const first = slug(fullName.trim().split(/\s+/)[0] ?? "") || "employee";
  const biz = slug(businessName) || "store";
  return `${first}.${biz}`.slice(0, 40);
}

export function oneTimeCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}
