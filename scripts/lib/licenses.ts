// Copyright 1822 LACROSSE LLC
export const ALLOW: ReadonlySet<string> = new Set([
  "MIT",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Apache-2.0",
  "0BSD",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "CC-BY-4.0",
  "Python-2.0",
  "MPL-2.0",
]);

// D17 (PLAN.md): LGPL-2.1 and LGPL-3.0 are allowed for packages that are dev-only in
// package-lock.json. Packages that ship in the Worker keep the strict ALLOW list. The deprecated
// spellings are listed because older package.json files still use them.
export const DEV_ONLY_ALLOW: ReadonlySet<string> = new Set([
  "LGPL-2.1-only",
  "LGPL-2.1-or-later",
  "LGPL-3.0-only",
  "LGPL-3.0-or-later",
  "LGPL-2.1",
  "LGPL-2.1+",
  "LGPL-3.0",
  "LGPL-3.0+",
]);

/**
 * Dev-only means the lockfile entry says `"dev": true`. `devOptional`, `optional`, or a missing or
 * non-boolean flag all count as production (fail closed).
 */
export function isDevOnly(entry: unknown): boolean {
  return typeof entry === "object" && entry !== null && (entry as { dev?: unknown }).dev === true;
}

const DEV_UNION: ReadonlySet<string> = new Set([...ALLOW, ...DEV_ONLY_ALLOW]);

/** Strict ALLOW for packages that ship; ALLOW plus DEV_ONLY_ALLOW for dev-only ones (D17). */
export function allowedFor(expr: string, devOnly: boolean): boolean {
  return allowed(expr, devOnly ? DEV_UNION : ALLOW);
}

/**
 * Evaluates an SPDX expression against an allowlist (default: the strict ALLOW). Grammar: OR
 * (lowest) < AND < WITH, with parentheses honoured. FAILS CLOSED: anything that does not parse
 * returns false.
 */
export function allowed(expr: string, list: ReadonlySet<string> = ALLOW): boolean {
  const tokens = expr.match(/\(|\)|[^\s()]+/g);
  if (!tokens || tokens.length === 0) return false;
  let pos = 0;

  const orExpr = (): boolean => {
    let v = andExpr();
    while (tokens[pos]?.toUpperCase() === "OR") {
      pos++;
      const r = andExpr();
      v = v || r;
    }
    return v;
  };
  const andExpr = (): boolean => {
    let v = atom();
    while (tokens[pos]?.toUpperCase() === "AND") {
      pos++;
      const r = atom();
      v = v && r;
    }
    return v;
  };
  const atom = (): boolean => {
    const t = tokens[pos++];
    if (t === undefined) throw new Error("unexpected end");
    if (t === "(") {
      const v = orExpr();
      if (tokens[pos++] !== ")") throw new Error("missing )");
      return v;
    }
    const upper = t.toUpperCase();
    if (t === ")" || upper === "AND" || upper === "OR" || upper === "WITH") {
      throw new Error(`unexpected ${t}`);
    }
    const ok = list.has(t);
    if (tokens[pos]?.toUpperCase() === "WITH") {
      pos++;
      if (tokens[pos++] === undefined) throw new Error("missing exception");
      // An exception only relaxes the base license, so the base must still be allowed.
    }
    return ok;
  };

  try {
    const v = orExpr();
    return pos === tokens.length ? v : false;
  } catch {
    return false;
  }
}
