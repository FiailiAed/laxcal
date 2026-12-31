// Copyright 1822 LACROSSE LLC
import { brotliCompressSync, constants } from "node:zlib";

// C1: every HTML response, with inlined CSS and script, is at most 14,000 bytes after Brotli q11.
// C9: if a page cannot fit, page the data. NEVER raise this limit. Never disable the check.
export const LIMIT = 14000;
// C1: CI warns above 12,000 bytes (Brotli q11).
export const WARN = 12000;

export type Measure = { q11: number; q4: number; raw: number };
export type Row = Measure & { name: string; path: string };

function brotli(buf: Buffer, quality: number): number {
  return brotliCompressSync(buf, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: quality,
      [constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
    },
  }).length;
}

export function measure(html: string): Measure {
  const buf = Buffer.from(html, "utf8");
  // q4 is report only (C1).
  return { q11: brotli(buf, 11), q4: brotli(buf, 4), raw: buf.length };
}

export function evaluate(rows: Row[]): { failures: string[]; warnings: string[] } {
  const failures: string[] = [];
  const warnings: string[] = [];
  for (const r of rows) {
    if (r.q11 > LIMIT)
      failures.push(`${r.name} (${r.path}): ${r.q11} bytes > ${LIMIT} (Brotli q11)`);
    else if (r.q11 > WARN)
      warnings.push(`${r.name} (${r.path}): ${r.q11} bytes > ${WARN} (Brotli q11)`);
  }
  return { failures, warnings };
}

function delta(now: number, before: number | undefined): string {
  if (before === undefined) return "new";
  const d = now - before;
  return d > 0 ? `+${d}` : String(d);
}

export function formatTable(rows: Row[], mainRows: Row[] = []): string {
  if (rows.length === 0) return "No pages registered.\n";
  const main = new Map(mainRows.map((r) => [r.path, r]));
  const lines = [
    "| Page | Path | Raw | Brotli q11 | vs main | Brotli q4 (report only) | Status |",
    "| --- | --- | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const r of rows) {
    const status = r.q11 > LIMIT ? "FAIL" : r.q11 > WARN ? "warn" : "ok";
    lines.push(
      `| ${r.name} | ${r.path} | ${r.raw} | ${r.q11} | ${delta(r.q11, main.get(r.path)?.q11)} | ${r.q4} | ${status} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}
