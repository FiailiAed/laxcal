// Copyright 1822 LACROSSE LLC
// Input rules for session types, locations and hours (WP5, AC-5.2, AC-5.3). Pure: no I/O.
import { type Checked, checkTimeZone } from "./org-setup.ts";

export const NAME_MAX = 80;
export const ADDRESS_MAX = 200;
export const SESSION_SLUG_MAX = 40;
export const MINUTES = { min: 15, max: 480, step: 15 } as const;
export const CAPACITY = { min: 1, max: 100 } as const;
export const PRICE_CENTS = { min: 0, max: 100_000 } as const;
export const BUFFER = { min: 0, max: 120, step: 5 } as const;
export const NOTICE_HOURS = { min: 0, max: 720 } as const;
export const DAYS_AHEAD = { min: 1, max: 365 } as const;
/** Locations per organization, so the location list on a form stays within the page budget (C1). */
export const MAX_LOCATIONS = 50;
/** Weekly rules per trainer that have not ended, so GET /app/hours reads a bounded set (C3). */
export const MAX_RULES = 50;

/** AC-5.2: shown wherever a paid session type cannot be active. */
export const PAID_REASON =
  "Paid sessions can be turned on after you connect Stripe. Set the price to 0 to offer it free now.";

/** AC-5.2: free types can always be active; paid types only once Stripe can take charges. */
export function activationBlock(priceCents: number, chargesEnabled: boolean): string | null {
  return priceCents > 0 && !chargesEnabled ? PAID_REASON : null;
}

// Control and Unicode format characters (bidi overrides, zero-width), as in org-setup.
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const HIDDEN = /[\u0000-\u001f\u007f]|\p{Cf}/u;

function text(input: string, max: number, empty: string | null): Checked<string> {
  const value = input.trim().replace(/\s+/g, " ");
  if (value === "" && empty !== null) return { ok: false, error: empty };
  if (value.length > max) return { ok: false, error: `Use at most ${max} characters.` };
  if (HIDDEN.test(value)) return { ok: false, error: "Remove the special characters." };
  return { ok: true, value };
}

export function checkSessionSlug(input: string): Checked<string> {
  const slug = input.trim().toLowerCase();
  if (slug.length < 1 || slug.length > SESSION_SLUG_MAX) {
    return { ok: false, error: `Use 1 to ${SESSION_SLUG_MAX} characters.` };
  }
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug)) {
    return {
      ok: false,
      error: "Use lower-case letters, digits and hyphens, not starting or ending with a hyphen.",
    };
  }
  return { ok: true, value: slug };
}

export function checkWhole(
  input: string,
  { min, max, step = 1 }: { min: number; max: number; step?: number },
): Checked<number> {
  const s = input.trim();
  const n = /^\d{1,6}$/.test(s) ? Number(s) : Number.NaN;
  if (!(n >= min && n <= max && n % step === 0)) {
    const of = step > 1 ? `a multiple of ${step}` : "a whole number";
    return { ok: false, error: `Enter ${of} from ${min} to ${max}.` };
  }
  return { ok: true, value: n };
}

/** Dollars as typed ("25", "25.5", "25.00") to integer cents. No floating point arithmetic. */
export function checkPrice(input: string): Checked<number> {
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(input.trim());
  const cents = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : Number.NaN;
  if (!(cents >= PRICE_CENTS.min && cents <= PRICE_CENTS.max)) {
    return { ok: false, error: "Enter a price in dollars from 0 to 1000, such as 25 or 25.00." };
  }
  return { ok: true, value: cents };
}

export function checkTime(input: string): Checked<string> {
  const s = input.trim();
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)
    ? { ok: true, value: s }
    : { ok: false, error: "Enter a time from 00:00 to 23:59." };
}

/** A real calendar date written YYYY-MM-DD. */
export function checkDate(input: string): Checked<string> {
  const s = input.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const at = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : Number.NaN;
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === s
    ? { ok: true, value: s }
    : { ok: false, error: "Enter a date as YYYY-MM-DD." };
}

export type Errors = Partial<Record<string, string>>;
export type Result<T> = { ok: true; value: T } | { ok: false; errors: Errors };
export type Input = Record<string, string>;

/** Collects the checked fields: the values when all pass, otherwise every error by field name. */
function collect<T extends Record<string, unknown>>(
  checks: {
    [K in keyof T]: Checked<T[K]>;
  },
): Result<T> {
  const errors: Errors = {};
  const value: Record<string, unknown> = {};
  for (const [key, c] of Object.entries(checks) as [string, Checked<unknown>][]) {
    if (c.ok) value[key] = c.value;
    else errors[key] = c.error;
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value: value as T };
}

export type SessionTypeValues = {
  name: string;
  slug: string;
  minutes: number;
  price: number;
  capacity: number;
  location_id: string | null;
  buffer_before_min: number;
  buffer_after_min: number;
  min_notice_hours: number;
  max_days_ahead: number;
};

/** Keys are the form field names. `location_id` ownership is checked by the database. */
export function checkSessionType(i: Input): Result<SessionTypeValues> {
  const get = (k: string) => i[k] ?? "";
  return collect<SessionTypeValues>({
    name: text(get("name"), NAME_MAX, "Enter a name."),
    slug: checkSessionSlug(get("slug")),
    minutes: checkWhole(get("minutes"), MINUTES),
    price: checkPrice(get("price")),
    capacity: checkWhole(get("capacity"), CAPACITY),
    location_id: { ok: true, value: get("location_id") || null },
    buffer_before_min: checkWhole(get("buffer_before_min"), BUFFER),
    buffer_after_min: checkWhole(get("buffer_after_min"), BUFFER),
    min_notice_hours: checkWhole(get("min_notice_hours"), NOTICE_HOURS),
    max_days_ahead: checkWhole(get("max_days_ahead"), DAYS_AHEAD),
  });
}

export type LocationValues = { name: string; address: string | null };

export function checkLocation(i: Input): Result<LocationValues> {
  const address = text(i.address ?? "", ADDRESS_MAX, null);
  return collect<LocationValues>({
    name: text(i.name ?? "", NAME_MAX, "Enter a name."),
    address: address.ok ? { ok: true, value: address.value || null } : address,
  });
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();

/** The calendar date in `tz` at `now` (unix seconds). */
export function localDate(now: number, tz: string): string {
  let fmt = dateFormats.get(tz);
  if (fmt === undefined) {
    // Built once per zone for the life of the isolate (WP7 perf): a formatter is a pure function
    // of its zone and holds no request data. Emptied past 64 zones.
    if (dateFormats.size >= 64) dateFormats.clear();
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dateFormats.set(tz, fmt);
  }
  const parts = fmt.formatToParts(now * 1000);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function addDays(date: string, days: number): string {
  const at = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(at).toISOString().slice(0, 10);
}

/**
 * P4: the abbreviation shown beside a time. With `date`, the one in force on that day (EST or EDT);
 * without, the season-free form for a weekly time (ET).
 */
export function zoneLabel(tz: string, date?: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    timeZoneName: date ? "short" : "shortGeneric",
  }).formatToParts(date ? Date.parse(`${date}T12:00:00Z`) : 0);
  return parts.find((p) => p.type === "timeZoneName")?.value ?? tz;
}

export type RuleValues = {
  weekday: number;
  start: string;
  end: string;
  tz: string;
  valid_from: string | null;
  valid_to: string | null;
};

function optionalDate(input: string): Checked<string | null> {
  return input.trim() === "" ? { ok: true, value: null } : checkDate(input);
}

function endAfterStart(errors: Errors, start: string, end: string): void {
  if (!errors.start && !errors.end && start >= end) errors.end = "End must be after start.";
}

/** A weekly rule. An empty time zone means the organization's. `now` rejects an already-past end. */
export function checkRule(i: Input, orgTz: string, now: number): Result<RuleValues> {
  const result = collect<RuleValues>({
    weekday: checkWhole(i.weekday ?? "", { min: 0, max: 6 }),
    start: checkTime(i.start ?? ""),
    end: checkTime(i.end ?? ""),
    tz: checkTimeZone((i.tz ?? "").trim() || orgTz),
    valid_from: optionalDate(i.valid_from ?? ""),
    valid_to: optionalDate(i.valid_to ?? ""),
  });
  const errors: Errors = result.ok ? {} : result.errors;
  endAfterStart(errors, (i.start ?? "").trim(), (i.end ?? "").trim());
  if (result.ok) {
    const { valid_from: from, valid_to: to, tz } = result.value;
    if (from && to && from > to) errors.valid_to = "The last day must not be before the first day.";
    else if (to && to < localDate(now, tz)) errors.valid_to = "The last day is in the past.";
  }
  return result.ok && Object.keys(errors).length === 0 ? result : { ok: false, errors };
}

export type OverrideValues = {
  date: string;
  start: string;
  end: string;
  kind: "open" | "closed";
};

export function checkOverride(i: Input): Result<OverrideValues> {
  const kind = i.kind;
  const result = collect<OverrideValues>({
    date: checkDate(i.date ?? ""),
    start: checkTime(i.start ?? ""),
    end: checkTime(i.end ?? ""),
    kind:
      kind === "open" || kind === "closed"
        ? { ok: true, value: kind }
        : { ok: false, error: "Choose open or closed." },
  });
  const errors: Errors = result.ok ? {} : result.errors;
  endAfterStart(errors, (i.start ?? "").trim(), (i.end ?? "").trim());
  return result.ok && Object.keys(errors).length === 0 ? result : { ok: false, errors };
}

/** Longest value shown back on a re-rendered form, so a huge post cannot push a page past C1. */
export function clipValues(input: Input): Input {
  return Object.fromEntries(
    Object.entries(input).map(([k, v]) => [
      k,
      v.slice(0, k === "address" ? 2 * ADDRESS_MAX : 2 * NAME_MAX),
    ]),
  );
}
