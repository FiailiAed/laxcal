// Copyright 1822 LACROSSE LLC
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const SRC = "tests/fixtures/src-reads-used_col";
const CREATE = "CREATE TABLE widget (id INTEGER PRIMARY KEY, used_col TEXT, other TEXT);\n";

type Result = { status: number | null; stdout: string; stderr: string };

/** Async so the cases can run concurrently: each one starts wrangler (seconds) in its own temp dirs. */
const run = (args: string[], env: NodeJS.ProcessEnv = process.env): Promise<Result> =>
  new Promise((done, fail) => {
    const p = spawn(
      "node",
      ["--experimental-strip-types", "scripts/check-migrations.ts", ...args],
      {
        env,
      },
    );
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (b: Buffer) => {
      stdout += b.toString();
    });
    p.stderr.on("data", (b: Buffer) => {
      stderr += b.toString();
    });
    p.on("error", fail);
    p.on("close", (status) => done({ status, stdout, stderr }));
  });

// Every case writes its own migrations folder and the script uses its own temp D1, so sharing
// nothing and running concurrently is sound.
const test = it.concurrent;

/** Writes a throwaway migrations folder (nothing is committed). */
function migrations(...files: string[]): string {
  const d = mkdtempSync(join(tmpdir(), "laxcal-fixture-"));
  files.forEach((sql, i) => {
    writeFileSync(join(d, `000${i + 1}_m.sql`), sql);
  });
  return d;
}

const T = 60_000;

test(
  "accepts a clean migrations folder",
  async () => {
    const r = await run(["--local-only", "--dir", "tests/fixtures/migrations-ok"]);
    expect(r.status, r.stderr).toBe(0);
  },
  T,
);

test(
  "rejects a migration that drops a column src reads",
  async () => {
    const r = await run(["--local-only", "--dir", "tests/fixtures/migrations-drop", "--src", SRC]);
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
  test(
    `fails when src reads the column: ${label}`,
    async () => {
      const dir = migrations(CREATE, sql);
      const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
      expect(r.status, r.stdout + r.stderr).toBe(1);
      expect(r.stderr.toLowerCase()).toContain("used_col");
    },
    T,
  );
}

test(
  "fails when src reads a renamed table",
  async () => {
    const dir = migrations(CREATE, "ALTER TABLE widget RENAME TO widget_old;");
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"widget"');
  },
  T,
);

test(
  "fails when src reads a renamed table with a schema prefix",
  async () => {
    const dir = migrations(CREATE, "ALTER TABLE main.widget RENAME TO w2;");
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stdout + r.stderr).toBe(1);
    expect(r.stderr).toContain('"widget"');
  },
  T,
);

test(
  "accepts a clean ADD COLUMN migration while src reads the table",
  async () => {
    const dir = migrations(CREATE, "ALTER TABLE widget ADD COLUMN extra TEXT;");
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
  },
  T,
);

test(
  "ignores destructive words inside comments",
  async () => {
    const dir = migrations(
      CREATE,
      "-- ALTER TABLE widget DROP COLUMN used_col;\n/* ALTER TABLE widget DROP used_col; */\nSELECT 1;",
    );
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stderr).toBe(0);
  },
  T,
);

test(
  "fails closed on DROP TABLE and asks for a human",
  async () => {
    const dir = migrations(CREATE, "DROP TABLE widget;");
    const r = await run(["--local-only", "--dir", dir, "--src", "tests/fixtures/migrations-ok"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("a human must confirm");
  },
  T,
);

test(
  "applies the --dir migrations: invalid SQL fails the check",
  async () => {
    const dir = migrations("THIS IS NOT SQL;");
    const r = await run(["--local-only", "--dir", dir, "--src", "tests/fixtures/migrations-ok"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("FAIL");
    // The reason is printed, not just the prefix (wrangler --json puts it on stdout).
    expect(r.stderr).toMatch(/schema diff could not run: [\s\S]*syntax error/);
  },
  T,
);

test(
  "without --local-only and without a token prints NOT RUN and fails",
  async () => {
    const r = await run(["--dir", "tests/fixtures/migrations-ok"], {
      ...process.env,
      CLOUDFLARE_API_TOKEN: "",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("NOT RUN: staging schema check needs Cloudflare secrets (H0.2)");
  },
  T,
);

// Review round 4: no whitespace between a keyword and a quoted name. SQLite applies all of these;
// the text patterns missed them, the schema diff (primary detector) sees the effect.
const noSpace: [string, string, string][] = [
  [
    'DROP COLUMN"name"',
    'ALTER TABLE widget DROP COLUMN"used_col";',
    '"widget.used_col" disappears',
  ],
  ['DROP"name"', 'ALTER TABLE widget DROP"used_col";', '"widget.used_col" disappears'],
  [
    'RENAME COLUMN"name"TO',
    'ALTER TABLE widget RENAME COLUMN"used_col"TO z;',
    '"widget.used_col" disappears',
  ],
  ['ALTER TABLE"name"RENAME', 'ALTER TABLE"widget"RENAME TO w2;', 'table "widget" disappears'],
  ['DROP TABLE"name"', 'DROP TABLE"widget";', 'table "widget" disappears'],
];
for (const [label, sql, finding] of noSpace) {
  test(
    `schema diff catches ${label}`,
    async () => {
      const dir = migrations(CREATE, sql);
      const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
      expect(r.status, r.stdout + r.stderr).toBe(1);
      expect(r.stderr).toContain(finding);
    },
    T,
  );
}

test(
  "schema diff catches a table rebuild that silently loses a column src reads",
  async () => {
    const dir = migrations(
      CREATE,
      [
        "CREATE TABLE widget_new (id INTEGER PRIMARY KEY, other TEXT);",
        "INSERT INTO widget_new (id, other) SELECT id, other FROM widget;",
        "DROP TABLE widget;",
        "ALTER TABLE widget_new RENAME TO widget;",
      ].join("\n"),
    );
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stdout + r.stderr).toBe(1);
    // The diff names the lost column; the text rule only asks a human about the DROP TABLE.
    expect(r.stderr).toContain('column "widget.used_col" disappears (schema diff)');
  },
  T,
);

test(
  "drop and re-add of the same column: the schema diff passes it, the text rule still fails it",
  async () => {
    // The name still exists after the file, so the diff reports nothing (its stated limitation:
    // names only, data loss is not seen). The secondary text detector still flags the DROP, and it
    // is kept so nothing caught before the diff is lost; the overall result is therefore exit 1.
    const dir = migrations(
      CREATE,
      "ALTER TABLE widget DROP COLUMN used_col;\nALTER TABLE widget ADD COLUMN used_col TEXT;",
    );
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.stderr).not.toContain("schema diff");
    expect(r.stderr).toContain('drops/renames "used_col"');
    expect(r.status, r.stdout + r.stderr).toBe(1);
  },
  T,
);

test(
  "schema diff alone passes a drop and re-add the text rule cannot see",
  async () => {
    // Same effect as above but spelled so the text patterns miss it (no space before the quote):
    // proves the diff by itself lets an unchanged column-name set through.
    const dir = migrations(
      CREATE,
      'ALTER TABLE widget DROP"used_col";\nALTER TABLE widget ADD COLUMN used_col TEXT;',
    );
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
  },
  T,
);

// Review round 5.
const OLD_SNAP = (n: number) =>
  `SELECT '#laxcal-snapshot' AS tbl, '' AS col UNION ALL SELECT 'widget', 'id' UNION ALL SELECT 'widget', 'used_col' UNION ALL SELECT 'widget', 'other' -- forged ${n}\n;`;

test(
  "a forged snapshot plus an unterminated comment cannot hide a drop",
  async () => {
    // Text patterns are evaded (no space before the quote); the forged rows imitate the old fixed
    // marker and the open /* swallows the real snapshot. The random marker makes the count fail.
    const dir = migrations(CREATE, `ALTER TABLE widget DROP"used_col";\n${OLD_SNAP(1)}\n/*`);
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stdout + r.stderr).toBe(1);
    expect(r.stderr).toContain("schema snapshots");
  },
  T,
);

test(
  "a table whose name only looks like _cf_% under LIKE wildcards is still diffed",
  async () => {
    // "xcfwidget" matches LIKE '_cf_%' ('_' = any character); it is a normal table.
    const dir = migrations(
      "CREATE TABLE xcfwidget (id INTEGER PRIMARY KEY, used_col TEXT);",
      'ALTER TABLE xcfwidget DROP"used_col";',
    );
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stdout + r.stderr).toBe(1);
    expect(r.stderr).toContain('"xcfwidget.used_col" disappears');
  },
  T,
);

test(
  "dropping a VIRTUAL generated column src reads fails",
  async () => {
    // pragma_table_info does not list generated columns; table_xinfo does.
    const dir = migrations(
      "CREATE TABLE widget (id INTEGER PRIMARY KEY, a INTEGER, used_col INTEGER GENERATED ALWAYS AS (a + 1) VIRTUAL);",
      'ALTER TABLE widget DROP"used_col";',
    );
    const r = await run(["--local-only", "--dir", dir, "--src", SRC]);
    expect(r.status, r.stdout + r.stderr).toBe(1);
    expect(r.stderr).toContain('"widget.used_col" disappears');
  },
  T,
);
