// Copyright 1822 LACROSSE LLC
// Check 4, released migrations (WP7 review S-A): a migration that is already on main has been, or
// will be, applied to staging and production. Editing or deleting it would leave those databases
// out of step with the file, so it must never change; a fix is a new migration (DM6). New files
// are fine, but only after the last migration on the base branch: staging applies migrations in
// name order, so an earlier name would run out of order. Git decides: the files under the
// migrations folder that differ from the merge base with the base branch, committed or not.
// Every change other than an add fails: modified, deleted, type changed (a file replaced by a
// symlink), and renames (a delete plus an add).
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { relative, resolve } from "node:path";

const git = (cwd: string, args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * The problems in `git diff --name-status --no-renames` output. `baseFiles` are the migration
 * files on the base branch. Every status except A (added) fails; an added .sql file fails when
 * its name sorts before the last .sql file on the base branch.
 */
export function releasedProblems(nameStatus: string, baseFiles: readonly string[] = []): string[] {
  const last = baseFiles
    .map(basename)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .at(-1);
  const problems: string[] = [];
  for (const line of nameStatus.split("\n")) {
    if (line.trim() === "") continue;
    const [status = "", ...paths] = line.trim().split(/\t+/);
    const path = paths.join(" ");
    if (status === "M") problems.push(`${path}: changes a migration that is already on main`);
    else if (status === "D") problems.push(`${path}: deletes a migration that is already on main`);
    else if (status !== "A")
      problems.push(`${path}: ${status} change to a migration that is already on main`);
    else if (path.endsWith(".sql") && last !== undefined && basename(path) < last)
      problems.push(
        `${path}: a new migration must sort after ${last}, the last one on main (staging applies them in name order)`,
      );
  }
  return problems;
}

export type ReleasedCheck =
  | { ran: true; base: string; problems: string[] }
  | { ran: false; reason: string };

/**
 * Compares `dir` with the merge base of `baseRef` (default origin/main) and HEAD. Runs only when
 * `dir` is the migrations/ folder at the top of a git work tree; other folders (the script's own
 * test fixtures) are skipped with a reason. When it runs, a missing base ref throws: the check
 * fails closed rather than passing without a comparison.
 */
export function checkReleased(dir: string, baseRef = "origin/main"): ReleasedCheck {
  let abs: string;
  let root: string;
  try {
    // Real paths on both sides: macOS links /var to /private/var, and git reports the real one.
    abs = realpathSync(resolve(dir));
    root = realpathSync(git(abs, ["rev-parse", "--show-toplevel"]).trim());
  } catch {
    return { ran: false, reason: `${dir} is not in a git work tree` };
  }
  // Only the repository's own migrations/ folder is applied to databases, so only it is guarded.
  // Other folders (the script's test fixtures) may change freely.
  const rel = relative(root, abs);
  if (rel !== "migrations") {
    return { ran: false, reason: `${rel || "."} is not the repository's migrations/ folder` };
  }
  let base: string;
  try {
    base = git(root, ["merge-base", baseRef, "HEAD"]).trim();
  } catch {
    throw new Error(
      `released-migration check: no merge base with ${baseRef} (fetch it; CI needs fetch-depth: 0)`,
    );
  }
  // No --diff-filter: every status is read, and only A passes (releasedProblems).
  const out = git(root, ["diff", "--no-renames", "--name-status", base, "--", rel]);
  const baseFiles = git(root, ["ls-tree", "--name-only", base, "--", `${rel}/`])
    .split("\n")
    .filter(Boolean);
  return { ran: true, base, problems: releasedProblems(out, baseFiles) };
}
