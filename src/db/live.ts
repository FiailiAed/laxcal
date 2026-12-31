// Copyright 1822 LACROSSE LLC
// DM5: a live booking is `confirmed`, or `held` with hold_expires_at > now. Every query that counts
// seats or checks claims uses this one fragment, so correctness never depends on a cleanup job.
// `alias` is the bookings alias in the query; the fragment takes one parameter: now (unix seconds).
export function live(alias: string): string {
  return `(${alias}.status = 'confirmed' OR (${alias}.status = 'held' AND ${alias}.hold_expires_at > ?))`;
}
