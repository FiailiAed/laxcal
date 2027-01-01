// Copyright 1822 LACROSSE LLC
// availability_rules, availability_overrides, calendars, busy_blocks: the inputs of the
// availability engine (PLAN 8.1) and the trainer's hours page.
//
// These tables belong to a trainer, not an organization: a trainer's hours and calendars are the
// same in every organization they work for, and so is their busy time. Every function still takes
// orgId first (SEC4) and returns nothing unless the trainer is a member of that organization.
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";

export const UNSCOPED = [] as const;

export type Rule = {
  id: string;
  weekday: number;
  startLocal: string;
  endLocal: string;
  tz: string;
  validFrom: string | null;
  validTo: string | null;
};

export type Override = {
  id: string;
  localDate: string;
  startLocal: string;
  endLocal: string;
  kind: "open" | "closed";
};

/** A busy interval. No title: DM4 shows titles only to the owning trainer. */
export type BusyInterval = { startAt: number; endAt: number };

/** A busy block with its title, for the owning trainer's own week view only (DM4). */
export type OwnBusyBlock = BusyInterval & { id: string; title: string | null; isLaxcal: number };

const MEMBER = "EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = ? AND m.user_id = ?)";

// Busy blocks overlapping [from, to) on the trainer's conflict calendars. The index search is on
// end_at > from, so it reads only blocks that have not ended; sync keeps those to about 60 days.
const BUSY_FROM = `FROM calendar_connections cc
  JOIN calendars c ON c.connection_id = cc.id AND c.checks_conflicts = 1
  JOIN busy_blocks b ON b.calendar_id = c.id
  WHERE ${MEMBER} AND cc.user_id = ?
    AND b.end_at > ? AND b.start_at < ?`;

const queries = {
  rules: `SELECT id, weekday, start_local AS startLocal, end_local AS endLocal, tz,
    valid_from AS validFrom, valid_to AS validTo
    FROM availability_rules r
    WHERE ${MEMBER} AND r.trainer_id = ?
    ORDER BY r.weekday, r.start_local, r.id`,
  overrides: `SELECT id, local_date AS localDate, start_local AS startLocal,
    end_local AS endLocal, kind
    FROM availability_overrides o
    WHERE ${MEMBER} AND o.trainer_id = ? AND o.local_date >= ? AND o.local_date <= ?
    ORDER BY o.local_date, o.start_local, o.id`,
  busy: `SELECT b.start_at AS startAt, b.end_at AS endAt ${BUSY_FROM}
    ORDER BY b.start_at, b.end_at`,
  ownBusy: `SELECT b.id, b.start_at AS startAt, b.end_at AS endAt, b.title, b.is_laxcal AS isLaxcal
    ${BUSY_FROM} ORDER BY b.start_at, b.end_at, b.id`,
  insertRule: `INSERT INTO availability_rules (id, trainer_id, weekday, start_local, end_local, tz,
    valid_from, valid_to, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE EXISTS
      (SELECT 1 FROM memberships m WHERE m.org_id = ?10 AND m.user_id = ?2)`,
  insertOverride: `INSERT INTO availability_overrides (id, trainer_id, local_date, start_local,
    end_local, kind, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS
      (SELECT 1 FROM memberships m WHERE m.org_id = ?8 AND m.user_id = ?2)`,
} as const;

export async function listRules(orgId: string, trainerId: string, db: Db): Promise<Rule[]> {
  return (await unwrap(db).prepare(queries.rules).bind(orgId, trainerId, trainerId).all<Rule>())
    .results;
}

/** Overrides with local_date in [fromDate, toDate], both 'YYYY-MM-DD'. */
export async function listOverrides(
  orgId: string,
  trainerId: string,
  fromDate: string,
  toDate: string,
  db: Db,
): Promise<Override[]> {
  return (
    await unwrap(db)
      .prepare(queries.overrides)
      .bind(orgId, trainerId, trainerId, fromDate, toDate)
      .all<Override>()
  ).results;
}

/** Busy intervals overlapping [fromAt, toAt) on the trainer's conflict calendars. */
export async function listBusyIntervals(
  orgId: string,
  trainerId: string,
  fromAt: number,
  toAt: number,
  db: Db,
): Promise<BusyInterval[]> {
  return (
    await unwrap(db)
      .prepare(queries.busy)
      .bind(orgId, trainerId, trainerId, fromAt, toAt)
      .all<BusyInterval>()
  ).results;
}

/**
 * GET /app?week=: the trainer's own busy blocks with titles. DM4: titles are shown only to the
 * owning trainer, so the caller passes the signed-in user's id as `signedInUserId` and gets
 * nothing unless it is the trainer.
 */
export async function listOwnBusyBlocks(
  orgId: string,
  trainerId: string,
  signedInUserId: string,
  fromAt: number,
  toAt: number,
  db: Db,
): Promise<OwnBusyBlock[]> {
  if (signedInUserId !== trainerId) return [];
  return (
    await unwrap(db)
      .prepare(queries.ownBusy)
      .bind(orgId, trainerId, trainerId, fromAt, toAt)
      .all<OwnBusyBlock>()
  ).results;
}

/** Returns false and writes nothing when the trainer is not a member of the organization. */
export async function createRule(
  orgId: string,
  trainerId: string,
  rule: Rule & { createdAt: number },
  db: Db,
): Promise<boolean> {
  const res = await unwrap(db)
    .prepare(queries.insertRule)
    .bind(
      rule.id,
      trainerId,
      rule.weekday,
      rule.startLocal,
      rule.endLocal,
      rule.tz,
      rule.validFrom,
      rule.validTo,
      rule.createdAt,
      orgId,
    )
    .run();
  return res.meta.changes === 1;
}

/** Returns false and writes nothing when the trainer is not a member of the organization. */
export async function createOverride(
  orgId: string,
  trainerId: string,
  o: Override & { createdAt: number },
  db: Db,
): Promise<boolean> {
  const res = await unwrap(db)
    .prepare(queries.insertOverride)
    .bind(o.id, trainerId, o.localDate, o.startLocal, o.endLocal, o.kind, o.createdAt, orgId)
    .run();
  return res.meta.changes === 1;
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
