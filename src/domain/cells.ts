// Copyright 1822 LACROSSE LLC
// Claim intervals and 15 minute cells (PLAN 8.1 step 6, 8.2 invariant I1). Pure: no I/O.
// Shared by the availability engine (WP6) and the slot claim code (WP7), so both agree on which
// cells an occurrence holds.

/**
 * One cell is 15 minutes. Cells are aligned to the UTC grid: a cell starts at a multiple of 900.
 */
export const CELL_SECONDS = 900;

/** A half-open interval [startAt, endAt) in unix seconds. Touching intervals do not overlap. */
export type Interval = { startAt: number; endAt: number };

/**
 * The time an occurrence holds on the trainer's calendar: from `bufferBeforeMin` minutes before
 * its start to `bufferAfterMin` minutes after its end.
 */
export function claimInterval(
  startAt: number,
  endAt: number,
  bufferBeforeMin: number,
  bufferAfterMin: number,
): Interval {
  return { startAt: startAt - bufferBeforeMin * 60, endAt: endAt + bufferAfterMin * 60 };
}

/**
 * The first cell start and the end of the last cell that cover `claim`: every cell that shares at
 * least one second with [startAt, endAt). An empty interval covers no cells (first === end).
 */
export function cellSpan(claim: Interval): { first: number; end: number } {
  if (!(claim.endAt > claim.startAt)) return { first: 0, end: 0 };
  const first = Math.floor(claim.startAt / CELL_SECONDS) * CELL_SECONDS;
  const end = Math.ceil(claim.endAt / CELL_SECONDS) * CELL_SECONDS;
  return { first, end };
}

/**
 * The start of every cell `claim` covers, ascending. These are the `slot_claims.cell_start` rows.
 */
export function claimCells(claim: Interval): number[] {
  const { first, end } = cellSpan(claim);
  const cells: number[] = [];
  for (let c = first; c < end; c += CELL_SECONDS) cells.push(c);
  return cells;
}
