// Copyright 1822 LACROSSE LLC
// /app/start input rules (WP4). Pure: no I/O.

/** P6: these can never be organization slugs, because they are LAXCAL's own top-level paths. */
export const RESERVED_SLUGS = [
  "app",
  "admin",
  "b",
  "login",
  "auth",
  "webhooks",
  "healthz",
  "privacy",
  "terms",
  "static",
] as const;

export const SLUG_MIN = 3;
export const SLUG_MAX = 40;
export const NAME_MAX = 80;

/**
 * Slug rule: 3 to 40 characters of lower-case a-z, 0-9 and hyphens; starts and ends with a letter
 * or digit; no two hyphens in a row; not a P6 reserved word. Input is trimmed and lower-cased first.
 */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

export function checkSlug(input: string): Checked<string> {
  const slug = input.trim().toLowerCase();
  // P6 first, so every reserved word gets the same answer, even the one-letter "b".
  if ((RESERVED_SLUGS as readonly string[]).includes(slug)) {
    return { ok: false, error: "That link name is reserved. Choose another." };
  }
  if (slug.length < SLUG_MIN || slug.length > SLUG_MAX) {
    return { ok: false, error: `Use ${SLUG_MIN} to ${SLUG_MAX} characters.` };
  }
  if (!SLUG.test(slug)) {
    return {
      ok: false,
      error:
        "Use lower-case letters, digits and single hyphens, starting and ending with a letter or digit.",
    };
  }
  return { ok: true, value: slug };
}

export function checkName(input: string): Checked<string> {
  const name = input.trim().replace(/\s+/g, " ");
  if (name === "") return { ok: false, error: "Enter the organization name." };
  if (name.length > NAME_MAX) return { ok: false, error: `Use at most ${NAME_MAX} characters.` };
  // Control characters, and Unicode format characters (\p{Cf}: bidi overrides such as U+202E,
  // zero-width characters such as U+200B and U+200D; U+FEFF is white space to JavaScript and is
  // already trimmed or collapsed above), which can make a name display as
  // something other than what it is (WP4 security review).
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
  if (/[\u0000-\u001f\u007f]|\p{Cf}/u.test(name)) {
    return { ok: false, error: "Remove the special characters." };
  }
  return { ok: true, value: name };
}

/** An IANA time zone that Intl knows, in its canonical spelling (DM1). */
export function checkTimeZone(input: string): Checked<string> {
  const tz = input.trim();
  if (tz === "" || tz.length > 64) return { ok: false, error: "Enter a time zone." };
  try {
    const value = new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
    return { ok: true, value };
  } catch {
    return { ok: false, error: "Enter a time zone such as America/New_York." };
  }
}

/** Longest form value shown back on a re-rendered /app/start, so a huge post cannot bloat the page (C1). */
export const ECHO_MAX = { name: 2 * NAME_MAX, slug: SLUG_MAX + 10, tz: 64 } as const;

/** The submitted text values, clipped for re-display. Validation always sees the full input. */
export function clipForEcho(v: { name: string; slug: string; tz: string }) {
  return {
    name: v.name.slice(0, ECHO_MAX.name),
    slug: v.slug.slice(0, ECHO_MAX.slug),
    tz: v.tz.slice(0, ECHO_MAX.tz),
  };
}
