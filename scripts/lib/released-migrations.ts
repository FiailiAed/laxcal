// Copyright 1822 LACROSSE LLC
// Check 4, released migrations (WP7 review S-A): a migration that is already on main has been, or
// will be, applied to staging and production. Editing or deleting it would leave those databases
// out of step with the file, so it must never change; a fix is a new migration (DM6). New files
// are fine. Git decides: the files under the migrations folder that differ from the merge base
// with the base branch, committed or not. Renames count as a delete plus an add.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { relative, resolve } from "node:path";

const git = (cwd: string, args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The problems in `git diff --name-status` output: every modified (M) or deleted (D) file. */
export function releasedProblems(nameStatus: string): string[] {
  const problems: string[] = [];
  for (const line of nameStatus.split("\n")) {
    const [status = "", ...paths] = line.trim().split(/\t+/);
    const path = paths.join(" ");
    if (status === "M") problems.push(`${path}: changes a migration that is already on main`);
    if (status === "D") problems.push(`${path}: deletes a migration that is already on main`);
  }
  return problems;
}

export type ReleasedCheck =
  | { ran: true; base: string; problems: string[] }
  | { ran: false; reason: string };

/**
 * Compares `dir` with the merge base of `baseRef` (default origin/main) and HEAD. Not run when
 * `dir` is not inside a git work tree (the script's own fixture folders). Inside one, a missing
 * base ref throws: the check fails closed rather than passing without a comparison.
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
  let base: string;
  try {
    base = git(root, ["merge-base", baseRef, "HEAD"]).trim();
  } catch {
    throw new Error(
      `released-migration check: no merge base with ${baseRef} (fetch it; CI needs fetch-depth: 0)`,
    );
  }
  const out = git(root, [
    "diff",
    "--no-renames",
    "--name-status",
    "--diff-filter=MD",
    base,
    "--",
    relative(root, abs) || ".",
  ]);
  return { ran: true, base, problems: releasedProblems(out) };
}
