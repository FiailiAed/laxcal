// Copyright 1822 LACROSSE LLC
import { brotliCompressSync, constants } from "node:zlib";

// C1: every HTML response, with inlined CSS and script, is at most 14,000 bytes after Brotli q4,
// the level Cloudflare sends (D24). q11 is report only.
// C9: if a page cannot fit, page the data. NEVER raise this limit. Never disable the check.
export const LIMIT = 14000;
// C1: CI warns above 12,000 bytes (Brotli q4).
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
  // q4 is judged, q11 is report only (C1, D24).
  return { q11: brotli(buf, 11), q4: brotli(buf, 4), raw: buf.length };
}

export function evaluate(rows: Row[]): { failures: string[]; warnings: string[] } {
  const failures: string[] = [];
  const warnings: string[] = [];
  for (const r of rows) {
    if (r.q4 > LIMIT) failures.push(`${r.name} (${r.path}): ${r.q4} bytes > ${LIMIT} (Brotli q4)`);
    else if (r.q4 > WARN)
      warnings.push(`${r.name} (${r.path}): ${r.q4} bytes > ${WARN} (Brotli q4)`);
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
    "| Page | Path | Raw | Brotli q4 | vs main | Brotli q11 (report only) | Status |",
    "| --- | --- | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const r of rows) {
    const status = r.q4 > LIMIT ? "FAIL" : r.q4 > WARN ? "warn" : "ok";
    lines.push(
      `| ${r.name} | ${r.path} | ${r.raw} | ${r.q4} | ${delta(r.q4, main.get(r.path)?.q4)} | ${r.q11} | ${status} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}
