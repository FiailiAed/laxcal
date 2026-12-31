// Copyright 1822 LACROSSE LLC
// organizations. Trainer-facing functions take orgId first (SEC4).
import type { Sql } from "../platform/sql.ts";

/** Exported functions that are not scoped by an organization, and why. */
export const UNSCOPED = [
  "getOrgBySlug", // public: the slug in the URL is how a booker names the organization
  "createOrganization", // creates the organization, so no orgId exists yet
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

const COLUMNS = `id, name, theme_primary AS themePrimary, theme_bg AS themeBg,
  theme_text AS themeText, logo_key AS logoKey, slug, tz, cancel_cutoff_hours AS cancelCutoffHours,
  refund_rule AS refundRule, stripe_account_id AS stripeAccountId,
  stripe_charges_enabled AS stripeChargesEnabled, marketing_consent_at AS marketingConsentAt,
  created_at AS createdAt`;

const queries = {
  bySlug: `SELECT ${COLUMNS} FROM organizations WHERE slug = ?`,
  byId: `SELECT ${COLUMNS} FROM organizations WHERE id = ?`,
  insert: `INSERT INTO organizations (id, slug, name, tz, marketing_consent_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`,
} as const;

export function getOrgBySlug(slug: string, db: Sql): Promise<Organization | null> {
  return db.prepare(queries.bySlug).bind(slug).first<Organization>();
}

export function getOrganization(orgId: string, db: Sql): Promise<Organization | null> {
  return db.prepare(queries.byId).bind(orgId).first<Organization>();
}

export type NewOrganization = {
  id: string;
  slug: string;
  name: string;
  tz: string;
  marketingConsentAt: number | null;
  createdAt: number;
};

export async function createOrganization(org: NewOrganization, db: Sql): Promise<void> {
  await db
    .prepare(queries.insert)
    .bind(org.id, org.slug, org.name, org.tz, org.marketingConsentAt, org.createdAt)
    .run();
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
