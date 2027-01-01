// Copyright 1822 LACROSSE LLC
// organizations. Trainer-facing functions take orgId first (SEC4).
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";

/** Exported functions that are not scoped by an organization, and why. */
export const UNSCOPED = [
  "getOrgBySlug", // public: the slug in the URL is how a booker names the organization
  "createOrganization", // creates the organization, so no orgId exists yet
  "createOrganizationWithOwner", // /app/start: creates the organization and its first member
] as const;

export type Organization = {
  id: string;
  slug: string;
  name: string;
  tz: string;
  themePrimary: string | null;
  themeBg: string | null;
  themeText: string | null;
  logoKey: string | null;
  cancelCutoffHours: number;
  refundRule: string;
  stripeAccountId: string | null;
  stripeChargesEnabled: number;
  marketingConsentAt: number | null;
  createdAt: number;
};

/** The Organization select list; src/db/public.ts reuses it for its one-batch pages. */
export const ORG_COLUMNS = `id, name, theme_primary AS themePrimary, theme_bg AS themeBg,
  theme_text AS themeText, logo_key AS logoKey, slug, tz, cancel_cutoff_hours AS cancelCutoffHours,
  refund_rule AS refundRule, stripe_account_id AS stripeAccountId,
  stripe_charges_enabled AS stripeChargesEnabled, marketing_consent_at AS marketingConsentAt,
  created_at AS createdAt`;

const queries = {
  bySlug: `SELECT ${ORG_COLUMNS} FROM organizations WHERE slug = ?`,
  byId: `SELECT ${ORG_COLUMNS} FROM organizations WHERE id = ?`,
  insert: `INSERT INTO organizations (id, slug, name, tz, marketing_consent_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`,
  // WP4 security review (LOW): both inserts are conditional on the user having no membership, and
  // run in one batch (one transaction), so two concurrent /app/start posts with different slugs
  // cannot give one user two organizations. The second insert adds the owner only if the first
  // inserted the organization (its id is fresh, so it exists only if this batch created it).
  insertIfNoMembership: `INSERT INTO organizations (id, slug, name, tz, marketing_consent_at, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6
    WHERE NOT EXISTS (SELECT 1 FROM memberships WHERE user_id = ?7)`,
  insertOwner: `INSERT INTO memberships (org_id, user_id, role, created_at)
    SELECT ?1, ?2, 'owner', ?3
    WHERE EXISTS (SELECT 1 FROM organizations WHERE id = ?1)`,
} as const;

export function getOrgBySlug(slug: string, db: Db): Promise<Organization | null> {
  return unwrap(db).prepare(queries.bySlug).bind(slug).first<Organization>();
}

export function getOrganization(orgId: string, db: Db): Promise<Organization | null> {
  return unwrap(db).prepare(queries.byId).bind(orgId).first<Organization>();
}

export type NewOrganization = {
  id: string;
  slug: string;
  name: string;
  tz: string;
  marketingConsentAt: number | null;
  createdAt: number;
};

export async function createOrganization(org: NewOrganization, db: Db): Promise<void> {
  await unwrap(db)
    .prepare(queries.insert)
    .bind(org.id, org.slug, org.name, org.tz, org.marketingConsentAt, org.createdAt)
    .run();
}

/** What createOrganizationWithOwner did. */
export type CreateResult = "created" | "slug-taken" | "has-organization";

/**
 * AC-4.3: the organization and the creator's owner membership in one D1 batch (one transaction).
 * Writes nothing and returns "has-organization" when the user already belongs to an organization
 * (decided inside the batch, so concurrent posts cannot both create one). Returns "slug-taken",
 * writing nothing, when the slug is taken. That is decided by looking the slug up again after the
 * batch failed (the batch rolled back), not by the error text, which D1 may word differently. Any
 * other failure is rethrown.
 */
export async function createOrganizationWithOwner(
  org: NewOrganization,
  ownerId: string,
  db: Db,
): Promise<CreateResult> {
  const sql = unwrap(db);
  try {
    const [inserted] = await sql.batch([
      sql
        .prepare(queries.insertIfNoMembership)
        .bind(org.id, org.slug, org.name, org.tz, org.marketingConsentAt, org.createdAt, ownerId),
      sql.prepare(queries.insertOwner).bind(org.id, ownerId, org.createdAt),
    ]);
    return inserted?.meta.changes === 1 ? "created" : "has-organization";
  } catch (e) {
    if (await getOrgBySlug(org.slug, db)) return "slug-taken";
    throw e;
  }
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
