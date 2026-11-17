// Copyright 1822 LACROSSE LLC
// Read version IDs for deploy.yml.
//   upload-id <ndjson file>   -> version_id of the last "version-upload" entry
//   current-id <json file>    -> id of the highest-percentage version in `wrangler deployments status --json`
// UNVERIFIED against the docs: WRANGLER_OUTPUT_FILE_PATH and the "version-upload" entry shape were
// read from the installed wrangler 4.163.0 source, not from developers.cloudflare.com. The
// `deployments status --json` shape is a guess (searches for the first version_id or id string).
import { readFileSync } from "node:fs";

export function uploadId(ndjson: string): string {
  const ids = ndjson
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { type?: string; version_id?: string })
    .filter((e) => e.type === "version-upload" && typeof e.version_id === "string")
    .map((e) => e.version_id as string);
  const id = ids.at(-1);
  if (!id) throw new Error("no version-upload entry with version_id found");
  return id;
}

type Candidate = { id: string; percentage: number };

/** A number or numeric string ("90"). Anything else throws: guessing 0 could pick the wrong rollback target. */
function percentageOf(raw: unknown, id: string): number {
  const n =
    typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "") ? Number(raw) : NaN;
  if (!Number.isFinite(n)) {
    throw new Error(`version ${id}: percentage ${JSON.stringify(raw)} is not a finite number`);
  }
  return n;
}

function collect(json: unknown, out: Candidate[]): void {
  if (Array.isArray(json)) {
    for (const x of json) collect(x, out);
  } else if (json && typeof json === "object") {
    const o = json as Record<string, unknown>;
    const id = typeof o.version_id === "string" ? o.version_id : undefined;
    if (id) {
      out.push({ id, percentage: percentageOf(o.percentage, id) });
    } else {
      for (const v of Object.values(o)) collect(v, out);
    }
  }
}

/** The version carrying the most traffic (ties: first listed). That is the rollback target. */
export function firstVersionId(json: unknown): string | undefined {
  const found: Candidate[] = [];
  collect(json, found);
  let best: Candidate | undefined;
  for (const c of found) if (!best || c.percentage > best.percentage) best = c;
  return best?.id;
}

if (process.argv[1]?.endsWith("wrangler-output.ts")) {
  const [cmd, file] = process.argv.slice(2);
  try {
    if (cmd === "upload-id" && file) console.log(uploadId(readFileSync(file, "utf8")));
    else if (cmd === "current-id") {
      const id = firstVersionId(JSON.parse(readFileSync(file ?? 0, "utf8")));
      if (!id) throw new Error("no version id found in deployments status output");
      console.log(id);
    } else throw new Error("usage: wrangler-output.ts upload-id <file> | current-id [file]");
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
