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

/**
 * Evaluates an SPDX expression against the allowlist. Grammar: OR (lowest) < AND < WITH, with
 * parentheses honoured. FAILS CLOSED: anything that does not parse returns false.
 */
export function allowed(expr: string): boolean {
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
    const ok = ALLOW.has(t);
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
