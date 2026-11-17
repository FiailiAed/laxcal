// Copyright 1822 LACROSSE LLC
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const SRC = "tests/fixtures/src-reads-used_col";
const CREATE = "CREATE TABLE widget (id INTEGER PRIMARY KEY, used_col TEXT, other TEXT);\n";

const run = (args: string[], env: NodeJS.ProcessEnv = process.env) =>
  spawnSync("node", ["--experimental-strip-types", "scripts/check-migrations.ts", ...args], {
    encoding: "utf8",
    env,
  });

/** Writes a throwaway migrations folder (nothing is committed). */
function migrations(...files: string[]): string {
  const d = mkdtempSync(join(tmpdir(), "laxcal-fixture-"));
  files.forEach((sql, i) => {
    writeFileSync(join(d, `000${i + 1}_m.sql`), sql);
  });
  return d;
}

const T = 60_000;

it(
  "accepts a clean migrations folder",
  () => {
    const r = run(["--local-only", "--dir", "tests/fixtures/migrations-ok"]);
    expect(r.status, r.stderr).toBe(0);
  },
  T,
);

it(
  "rejects a migration that drops a column src reads",
  () => {
    const r = run(["--local-only", "--dir", "tests/fixtures/migrations-drop", "--src", SRC]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("used_col");
  },
  T,
);

const evasions: [string, string][] = [
  ["COLUMN keyword omitted", "ALTER TABLE widget DROP used_col;"],
  ["upper case name", "ALTER TABLE widget DROP COLUMN USED_COL;"],
  ["RENAME without COLUMN", "ALTER TABLE widget RENAME used_col TO c2;"],
  ["RENAME COLUMN", "ALTER TABLE widget RENAME COLUMN used_col TO c2;"],
  ["quoted name", 'ALTER TABLE widget DROP COLUMN "used_col";'],
  ["backtick quoted name", "ALTER TABLE widget DROP COLUMN `used_col`;"],
  ["bracket quoted name", "ALTER TABLE widget DROP COLUMN [used_col];"],
  ["tokens split across newlines", "ALTER TABLE widget\nDROP\nCOLUMN\nused_col;"],
  ["comments between tokens", "ALTER TABLE widget DROP /* x */ COLUMN -- y\n used_col;"],
  // Review round 3, defect 1 a-c.
  ["single-quoted name", "ALTER TABLE widget DROP COLUMN 'used_col';"],
  [
    "'--' inside a string literal",
    "CREATE TABLE t (v TEXT);\nINSERT INTO t VALUES('--'); ALTER TABLE widget DROP COLUMN used_col;",
  ],
  [
    "'/*' and '*/' inside string literals",
    "CREATE TABLE t (v TEXT);\nINSERT INTO t VALUES('/*'); ALTER TABLE widget DROP COLUMN used_col; INSERT INTO t VALUES('*/');",
  ],
];
for (const [label, sql] of evasions) {
  it(
    `fails when src reads the column: ${label}`,
    () => {
      const dir = migrations(CREATE, sql);
      const r = run(["--local-only", "--dir", dir, "--src", SRC]);
      expect(r.status, r.stdout + r.stderr).toBe(1);
      expect(r.stderr.toLowerCase()).toContain("used_col");
    },
    T,
  );
}

it(
  "fails when src reads a renamed table",
  () => {
    const dir = migrations(CREATE, "ALTER TABLE widget RENAME TO widget_old;");
    const r = run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"widget"');
  },
  T,
);

it(
  "fails when src reads a renamed table with a schema prefix",
  () => {
    const dir = migrations(CREATE, "ALTER TABLE main.widget RENAME TO w2;");
    const r = run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stdout + r.stderr).toBe(1);
    expect(r.stderr).toContain('"widget"');
  },
  T,
);

it(
  "accepts a clean ADD COLUMN migration while src reads the table",
  () => {
    const dir = migrations(CREATE, "ALTER TABLE widget ADD COLUMN extra TEXT;");
    const r = run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
  },
  T,
);

it(
  "ignores destructive words inside comments",
  () => {
    const dir = migrations(
      CREATE,
      "-- ALTER TABLE widget DROP COLUMN used_col;\n/* ALTER TABLE widget DROP used_col; */\nSELECT 1;",
    );
    const r = run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stderr).toBe(0);
  },
  T,
);

it(
  "fails closed on DROP TABLE and asks for a human",
  () => {
    const dir = migrations(CREATE, "DROP TABLE widget;");
    const r = run(["--local-only", "--dir", dir, "--src", "tests/fixtures/migrations-ok"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("a human must confirm");
  },
  T,
);

it(
  "applies the --dir migrations: invalid SQL fails the check",
  () => {
    const dir = migrations("THIS IS NOT SQL;");
    const r = run(["--local-only", "--dir", dir, "--src", "tests/fixtures/migrations-ok"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("FAIL");
  },
  T,
);

it(
  "without --local-only and without a token prints NOT RUN and fails",
  () => {
    const r = run(["--dir", "tests/fixtures/migrations-ok"], {
      ...process.env,
      CLOUDFLARE_API_TOKEN: "",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("NOT RUN: staging schema check needs Cloudflare secrets (H0.2)");
  },
  T,
);
