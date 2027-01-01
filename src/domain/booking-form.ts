// Copyright 1822 LACROSSE LLC
// The booker form on /{org}/{session}/book (PLAN 9.1): name, email, phone, athlete first name, and
// a honeypot (SEC5). Plain-language messages. Pure.

export const BOOKER_NAME_MAX = 80;
export const EMAIL_MAX = 254;
export const PHONE_MAX = 40;
export const ATHLETE_MAX = 40;

/** Form field names. `website` is the honeypot: hidden from people, filled in by simple bots. */
export const FIELDS = ["name", "email", "phone", "athlete", "website"] as const;
export type FieldName = (typeof FIELDS)[number];

export type BookerValues = {
  name: string;
  /** Trimmed and lower-cased, so the per-email hold limit (SEC5) counts one address once. */
  email: string;
  /** Null when left empty: phone is optional. */
  phone: string | null;
  athlete: string;
};

export type BookerErrors = Partial<Record<Exclude<FieldName, "website">, string>>;

export type BookerResult =
  | { ok: true; value: BookerValues }
  | { ok: false; errors: BookerErrors }
  | { ok: false; honeypot: true };

/** Collapses runs of whitespace and trims. */
function clean(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Length in characters as a person counts them (an emoji is one). */
const length = (s: string) => Array.from(s).length;

export function checkBooker(input: Record<FieldName, string>): BookerResult {
  if (input.website !== "") return { ok: false, honeypot: true };
  const errors: BookerErrors = {};
  const name = clean(input.name);
  const email = input.email.trim().toLowerCase();
  const phone = clean(input.phone);
  const athlete = clean(input.athlete);

  if (name === "") errors.name = "Enter your name.";
  else if (length(name) > BOOKER_NAME_MAX)
    errors.name = `Use at most ${BOOKER_NAME_MAX} characters.`;

  if (email === "") errors.email = "Enter your email address.";
  else if (email.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    errors.email = "Enter an email address such as name@example.com.";

  if (phone !== "" && (length(phone) > PHONE_MAX || !/^\+?[0-9 ().-]{7,}$/.test(phone)))
    errors.phone = "Enter a phone number using digits, spaces and + ( ) - only, or leave it empty.";

  if (athlete === "") errors.athlete = "Enter the athlete's first name.";
  else if (length(athlete) > ATHLETE_MAX) errors.athlete = `Use at most ${ATHLETE_MAX} characters.`;

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { name, email, phone: phone === "" ? null : phone, athlete } };
}

/** Values shown back on a rejected form, cut short so a huge post cannot bloat the page (C1). */
export function echo(input: Record<FieldName, string>): Record<FieldName, string> {
  const cut = (s: string, n: number) => Array.from(s).slice(0, n).join("");
  return {
    name: cut(input.name, BOOKER_NAME_MAX + 10),
    email: cut(input.email, EMAIL_MAX + 10),
    phone: cut(input.phone, PHONE_MAX + 10),
    athlete: cut(input.athlete, ATHLETE_MAX + 10),
    website: "",
  };
}
