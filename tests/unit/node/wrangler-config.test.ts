// Copyright 1822 LACROSSE LLC
// WP4 security review (2026-12-31, MEDIUM): PR previews run on their own Worker and D1, never as
// versions of staging, which would inherit staging's secrets and database.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEV_PLACEHOLDER_KEY } from "../../../src/platform/rate-limit.ts";

type D1 = { binding: string; database_name: string; database_id: string; migrations_dir: string };
type EnvConfig = {
  name: string;
  workers_dev?: boolean;
  preview_urls?: boolean;
  routes?: unknown[];
  vars?: Record<string, string>;
  d1_databases: D1[];
};
type Config = EnvConfig & { env: Record<string, EnvConfig> };

/** Drops // and /* comments outside strings, so the JSONC file parses as JSON. */
function stripJsonComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i] ?? "";
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && src[i + 1] === "/") {
      const end = src.indexOf("\n", i);
      i = end < 0 ? src.length : end;
    } else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const config = JSON.parse(stripJsonComments(readFileSync("wrangler.jsonc", "utf8"))) as Config;
const envs = config.env;
const STAGING_DB = "627240fa-96a7-4ce0-bad6-407528a17e5c";
const PREVIEW_DB = "de0e624c-92c6-4ed7-aac1-04c6b6756600";
const PRODUCTION_DB = "2518d3ea-fd56-44db-9ca1-6491f1f27904";

describe("wrangler.jsonc environments", () => {
  it("the comment stripper keeps // inside strings", () => {
    expect(JSON.parse(stripJsonComments('{"u": "https://x" // c\n, /* d */ "v": 1}'))).toEqual({
      u: "https://x",
      v: 1,
    });
  });

  it("preview is its own Worker with its own database", () => {
    const p = envs.preview;
    expect(p?.name).toBe("laxcal-preview");
    expect(p?.workers_dev).toBe(true);
    expect(p?.preview_urls).toBe(true);
    expect(p?.d1_databases).toEqual([
      {
        binding: "DB",
        database_name: "laxcal-preview",
        database_id: PREVIEW_DB,
        migrations_dir: "migrations",
      },
    ]);
    for (const id of [STAGING_DB, PRODUCTION_DB])
      expect(p?.d1_databases[0]?.database_id).not.toBe(id);
  });

  it("preview uses the staging client ID and the only registered callback (sign-in never completes)", () => {
    expect(envs.preview?.vars).toEqual({
      GOOGLE_CLIENT_ID: envs.staging?.vars?.GOOGLE_CLIENT_ID,
      GOOGLE_REDIRECT_URI: "https://laxcal-staging.1822-lacrosse.workers.dev/auth/google/callback",
    });
  });

  it("staging serves no preview URLs and keeps its own database", () => {
    expect(envs.staging?.name).toBe("laxcal-staging");
    expect(envs.staging?.preview_urls).toBe(false);
    expect(envs.staging?.d1_databases[0]?.database_id).toBe(STAGING_DB);
  });

  it("production is unchanged", () => {
    expect(envs.production).toEqual({
      name: "laxcal-production",
      workers_dev: false,
      preview_urls: false,
      routes: [{ pattern: "laxcal.co", custom_domain: true }],
      d1_databases: [
        {
          binding: "DB",
          database_name: "laxcal-production",
          database_id: PRODUCTION_DB,
          migrations_dir: "migrations",
        },
      ],
    });
  });

  it("WP7: the booking keys are never plain vars; local values live in .dev.vars.example", () => {
    const keys = ["RATE_LIMIT_KEY", "FORM_TOKEN_KEY"];
    for (const [name, e] of [["top level", config] as const, ...Object.entries(envs)]) {
      const vars = (e as { vars?: Record<string, string> }).vars ?? {};
      for (const k of keys) expect(vars[k], `${name} must not define ${k}`).toBeUndefined();
    }
    const example = readFileSync(".dev.vars.example", "utf8");
    for (const k of keys) expect(example).toContain(`${k}=${DEV_PLACEHOLDER_KEY}`);
  });

  it("every Worker name and database is distinct", () => {
    const all = [config, ...Object.values(envs)];
    expect(new Set(all.map((e) => e.name)).size).toBe(all.length);
    expect(new Set(all.map((e) => e.d1_databases[0]?.database_id)).size).toBe(all.length);
  });
});
