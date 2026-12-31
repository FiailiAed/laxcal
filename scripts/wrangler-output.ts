// Copyright 1822 LACROSSE LLC
// Read version IDs for deploy.yml.
//   upload-id <ndjson file>   -> version_id of the last "version-upload" entry
//   current-id <json file>    -> id of the highest-percentage version in `wrangler deployments status --json`
//   deploy-url <ndjson file>  -> the https://*.workers.dev URL of the last "deploy" entry (staging, D22)
//   preview-url <ndjson file> -> the preview alias URL (else version preview URL) of the last "version-upload" entry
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

/**
 * D22: the staging smoke test reads its URL from the deploy, not from a fixed name.
 * The "deploy" entry's `targets: string[] | undefined` field is verified against the Wrangler source:
 * https://github.com/cloudflare/workers-sdk/blob/707cb6f22bd8685bce7d1dfa0b53853057200eee/packages/workers-utils/src/output.ts#L108-L124
 * and Wrangler prefixes https:// only on workers.dev targets:
 * https://github.com/cloudflare/workers-sdk/blob/b6efe36c5e985d476c26efa4d02c39589180e1bb/packages/deploy-helpers/src/triggers/deploy.ts#L610-L612
 * Also matches the installed wrangler 4.163.0. Fails closed: no guessed URL, ever.
 */
export function deployUrl(ndjson: string): string {
  const entries = ndjson
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { type?: string; targets?: unknown });
  const deploy = entries.filter((e) => e.type === "deploy").at(-1);
  if (!deploy) throw new Error("no deploy entry found in wrangler output");
  const targets = Array.isArray(deploy.targets) ? deploy.targets : [];
  for (const t of targets) {
    const origin = workersDevOrigin(t);
    if (origin) return origin;
  }
  throw new Error("deploy entry has no https URL ending in .workers.dev");
}

/**
 * The origin of `raw` if it is a strict https://<label>.workers.dev URL, else undefined.
 * Rejects: other schemes, other hosts (incl. `x.workers.dev@evil.com`), a trailing dot,
 * a non-default port, and empty labels (`https://.workers.dev`). The URL parser lowercases the host.
 */
export function workersDevOrigin(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.port !== "") return undefined;
  const labels = url.hostname.split(".");
  if (labels.length < 3 || labels.some((l) => l === "")) return undefined;
  if (!url.hostname.endsWith(".workers.dev")) return undefined;
  return url.origin;
}

/**
 * CI preview job: the URL of the PR's preview from `wrangler versions upload --preview-alias`.
 * The "version-upload" entry's `preview_url` and `preview_alias_url` (both `string | undefined`)
 * are verified against the Wrangler source:
 * https://github.com/cloudflare/workers-sdk/blob/707cb6f22bd8685bce7d1dfa0b53853057200eee/packages/workers-utils/src/output.ts#L190-L201
 * written here:
 * https://github.com/cloudflare/workers-sdk/blob/b6efe36c5e985d476c26efa4d02c39589180e1bb/packages/deploy-helpers/src/deploy/versions-upload.ts#L109-L116
 * Also matches the installed wrangler 4.163.0 (`versionsUpload` in wrangler-dist/cli.js).
 * Prefers the alias URL; falls back to the version URL. Both must pass workersDevOrigin. Fails closed.
 */
export function previewUrl(ndjson: string): string {
  const upload = ndjson
    .split("\n")
    .filter(Boolean)
    .map(
      (l) =>
        JSON.parse(l) as {
          type?: string;
          preview_url?: unknown;
          preview_alias_url?: unknown;
        },
    )
    .filter((e) => e.type === "version-upload")
    .at(-1);
  if (!upload) throw new Error("no version-upload entry found in wrangler output");
  const url = workersDevOrigin(upload.preview_alias_url) ?? workersDevOrigin(upload.preview_url);
  if (!url) throw new Error("version-upload entry has no https preview URL ending in .workers.dev");
  return url;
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
    else if (cmd === "deploy-url" && file) console.log(deployUrl(readFileSync(file, "utf8")));
    else if (cmd === "preview-url" && file) console.log(previewUrl(readFileSync(file, "utf8")));
    else if (cmd === "current-id") {
      const id = firstVersionId(JSON.parse(readFileSync(file ?? 0, "utf8")));
      if (!id) throw new Error("no version id found in deployments status output");
      console.log(id);
    } else
      throw new Error(
        "usage: wrangler-output.ts upload-id <file> | deploy-url <file> | preview-url <file> | current-id [file]",
      );
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
