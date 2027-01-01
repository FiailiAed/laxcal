// Copyright 1822 LACROSSE LLC
// Check 4, WP7 review S-A: a migration that is already on main may not be modified or deleted;
// new migrations are fine. Each case builds a throwaway git repository with a `main` branch and a
// feature branch, like a pull request against origin/main.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkReleased, releasedProblems } from "../../../scripts/lib/released-migrations.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" });

/** A repo whose `main` has migrations/0001 and 0002, checked out on branch `feature`. */
function repo(): string {
  const d = mkdtempSync(join(tmpdir(), "laxcal-released-"));
  git(d, "init", "-q", "-b", "main");
  git(d, "config", "user.email", "test@example.com");
  git(d, "config", "user.name", "Test");
  git(d, "config", "commit.gpgsign", "false");
  execFileSync("mkdir", [join(d, "migrations")]);
  writeFileSync(join(d, "migrations/0001_init.sql"), "CREATE TABLE a (id INTEGER);\n");
  writeFileSync(join(d, "migrations/0002_more.sql"), "CREATE TABLE b (id INTEGER);\n");
  writeFileSync(join(d, "README.md"), "x\n");
  git(d, "add", ".");
  git(d, "commit", "-q", "-m", "main");
  git(d, "checkout", "-q", "-b", "feature");
  return d;
}

const commit = (d: string) => {
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "change");
};

describe("released migrations", () => {
  it("a new migration, or changes outside migrations/, pass", () => {
    const d = repo();
    writeFileSync(join(d, "migrations/0003_new.sql"), "CREATE TABLE c (id INTEGER);\n");
    writeFileSync(join(d, "README.md"), "changed\n");
    commit(d);
    expect(checkReleased(join(d, "migrations"), "main")).toMatchObject({ ran: true, problems: [] });
  });

  it("a modified migration fails", () => {
    const d = repo();
    writeFileSync(join(d, "migrations/0002_more.sql"), "CREATE TABLE b (id INTEGER, x TEXT);\n");
    commit(d);
    expect(checkReleased(join(d, "migrations"), "main")).toMatchObject({
      problems: ["migrations/0002_more.sql: changes a migration that is already on main"],
    });
  });

  it("a deleted migration fails", () => {
    const d = repo();
    rmSync(join(d, "migrations/0001_init.sql"));
    commit(d);
    expect(checkReleased(join(d, "migrations"), "main")).toMatchObject({
      problems: ["migrations/0001_init.sql: deletes a migration that is already on main"],
    });
  });

  it("a renamed migration fails (a delete plus an add)", () => {
    const d = repo();
    renameSync(join(d, "migrations/0002_more.sql"), join(d, "migrations/0002_renamed.sql"));
    commit(d);
    const r = checkReleased(join(d, "migrations"), "main");
    expect(r.ran && r.problems).toEqual([
      "migrations/0002_more.sql: deletes a migration that is already on main",
    ]);
  });

  it("an uncommitted edit fails too", () => {
    const d = repo();
    writeFileSync(join(d, "migrations/0001_init.sql"), "-- edited\n");
    expect(checkReleased(join(d, "migrations"), "main")).toMatchObject({
      problems: ["migrations/0001_init.sql: changes a migration that is already on main"],
    });
  });

  it("fails closed when the base ref is missing, and skips outside a git work tree", () => {
    const d = repo();
    expect(() => checkReleased(join(d, "migrations"), "origin/main")).toThrow(/no merge base/);
    const outside = mkdtempSync(join(tmpdir(), "laxcal-nogit-"));
    expect(checkReleased(outside, "main")).toMatchObject({ ran: false });
    // Inside a repository, only its top-level migrations/ folder is guarded.
    execFileSync("mkdir", ["-p", join(d, "tests/fixtures/m")]);
    expect(checkReleased(join(d, "tests/fixtures/m"), "origin/main")).toMatchObject({
      ran: false,
      reason: "tests/fixtures/m is not the repository's migrations/ folder",
    });
  });

  it("parses name-status output: every status but A fails", () => {
    expect(
      releasedProblems(
        "M\tmigrations/a.sql\nD\tmigrations/b.sql\nA\tmigrations/c.sql\nT\tmigrations/d.sql\nX\tmigrations/e.sql\n",
      ),
    ).toEqual([
      "migrations/a.sql: changes a migration that is already on main",
      "migrations/b.sql: deletes a migration that is already on main",
      "migrations/d.sql: T change to a migration that is already on main",
      "migrations/e.sql: X change to a migration that is already on main",
    ]);
  });

  it("a migration replaced by a symlink (type change) fails", () => {
    const d = repo();
    rmSync(join(d, "migrations/0002_more.sql"));
    symlinkSync("0001_init.sql", join(d, "migrations/0002_more.sql"));
    commit(d);
    expect(checkReleased(join(d, "migrations"), "main")).toMatchObject({
      problems: ["migrations/0002_more.sql: T change to a migration that is already on main"],
    });
  });

  it("a new migration that sorts before the last one on main fails (out of order)", () => {
    const d = repo();
    writeFileSync(join(d, "migrations/0001_zz_late.sql"), "CREATE TABLE z (id INTEGER);\n");
    writeFileSync(join(d, "migrations/0003_ok.sql"), "CREATE TABLE y (id INTEGER);\n");
    commit(d);
    expect(checkReleased(join(d, "migrations"), "main")).toMatchObject({
      problems: [
        "migrations/0001_zz_late.sql: a new migration must sort after 0002_more.sql, the last one on main (staging applies them in name order)",
      ],
    });
  });

  it("scripts/check-migrations.ts stops with FAIL before applying anything", () => {
    const d = repo();
    writeFileSync(join(d, "migrations/0002_more.sql"), "CREATE TABLE b (id INTEGER, y TEXT);\n");
    commit(d);
    const r = spawnSync(
      "node",
      [
        "--experimental-strip-types",
        "scripts/check-migrations.ts",
        "--local-only",
        "--dir",
        join(d, "migrations"),
        "--base",
        "main",
      ],
      { encoding: "utf8" },
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("FAIL: migrations/0002_more.sql: changes a migration");
    expect(r.stdout).not.toContain("apply to an empty local D1");
  }, 60_000);
});
