/** Numbers, money and dates, written the way people read them. */
const tokensFmt = new Intl.NumberFormat("en-US");
const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export const tokens = (n: number) => tokensFmt.format(Math.round(n));
export const compact = (n: number) => (Math.abs(n) < 10_000 ? tokensFmt.format(Math.round(n)) : compactFmt.format(n));

/** Micro-dollars to dollars. Small amounts keep enough digits to be honest (never "$0.00" for a real charge). */
export function money(micros: number, opts: { precise?: boolean } = {}): string {
  const usd = micros / 1_000_000;
  if (opts.precise && usd !== 0 && Math.abs(usd) < 0.01) return `$${usd.toFixed(4)}`;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(usd);
}

export const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** A calendar day (YYYY-MM-DD) shown without shifting it through a time zone. */
export function day(d: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }): string {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
}

export function daysUntil(iso: string): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));
}

export const modeName = (m: string) => (m === "bulk_read" ? "Read" : m === "code_write" ? "Write" : m);
