export const isYmd = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
export function addDays(ymd: string, n: number) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "2026-12" style month. */
export const isYm = (s?: string) => !!s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
/** Month after (n = 1) or before (n = -1) a "YYYY-MM" month. */
export function nextYm(ym: string, n = 1) {
  const d = new Date(`${ym}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}
