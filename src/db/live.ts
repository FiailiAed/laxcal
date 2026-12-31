// Copyright 1822 LACROSSE LLC
// DM5: a live booking is `confirmed`, or `held` with hold_expires_at > now. Every query that counts
// seats or checks claims uses this one fragment, so correctness never depends on a cleanup job.
// `alias` is the bookings alias in the query; `nowParam` is the number of the numbered parameter
// (?N) that holds now (unix seconds). Queries that use it number all their parameters, so the bind
// order is explicit.
export function live(alias: string, nowParam: number): string {
  return `(${alias}.status = 'confirmed' OR (${alias}.status = 'held' AND ${alias}.hold_expires_at > ?${nowParam}))`;
}
