// Copyright 1822 LACROSSE LLC
// R3: sample the new version every 60 s for 10 minutes. Exit 2 if errors/requests > 1% or
// p95 server time > 150 ms. Fail closed: no data is a breach. Usage: rollout-guard.ts <version-id>
export const MAX_ERROR_RATE = 0.01;
export const MAX_P95_MS = 150;

export type Sample = { requests: number; errors: number; p95Ms: number };

/** Returns a breach message, or null when the samples are healthy. No samples = breach. */
export function judge(samples: Sample[]): string | null {
  const real = samples.filter((s) => s.requests > 0);
  if (real.length === 0) return "no data: fail closed";
  const requests = real.reduce((a, s) => a + s.requests, 0);
  const errors = real.reduce((a, s) => a + s.errors, 0);
  if (errors / requests > MAX_ERROR_RATE) {
    return `error rate ${((errors / requests) * 100).toFixed(2)}% > ${MAX_ERROR_RATE * 100}%`;
  }
  const worst = Math.max(...real.map((s) => s.p95Ms));
  if (worst > MAX_P95_MS) return `p95 ${worst} ms > ${MAX_P95_MS} ms`;
  return null;
}

/**
 * UNVERIFIED: the metrics source is not confirmed. Candidate: Cloudflare GraphQL Analytics API,
 * dataset `workersInvocationsAdaptive` (fields sum.requests, sum.errors, quantiles.cpuTimeP95 or
 * wallTime quantiles, dimension scriptVersion). Whether it can filter by version, and whether it
 * measures "server time", is unchecked. Until verified this throws, which the caller treats as
 * a breach (fail closed) so the rollout is rolled back rather than promoted blindly.
 */
export async function fetchSample(_versionId: string): Promise<Sample> {
  throw new Error("UNVERIFIED: metrics source not implemented (needs Cloudflare account)");
}

/** Integer >= 1, or null. Unset means the default of 10. */
export function parseRounds(raw: string | undefined): number | null {
  if (raw === undefined || raw === "") return 10;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 ? n : null;
}

/** 0 healthy, 2 breach, no data, or bad configuration. Samples are judged after the loop too. */
export async function runGuard(
  rounds: number | null,
  intervalMs: number,
  fetcher: (versionId: string) => Promise<Sample>,
  versionId: string,
): Promise<number> {
  if (rounds === null) {
    console.error("BREACH: GUARD_ROUNDS must be an integer >= 1");
    return 2;
  }
  const samples: Sample[] = [];
  for (let i = 0; i < rounds; i++) {
    try {
      samples.push(await fetcher(versionId));
    } catch (e) {
      console.error(`BREACH: ${e instanceof Error ? e.message : String(e)}`);
      return 2;
    }
    const early = judge(samples);
    if (early && !early.startsWith("no data")) {
      console.error(`BREACH: ${early}`);
      return 2;
    }
    if (i < rounds - 1) await new Promise((r) => setTimeout(r, intervalMs));
  }
  const breach = judge(samples);
  if (breach) {
    console.error(`BREACH: ${breach}`);
    return 2;
  }
  console.log("rollout guard: healthy");
  return 0;
}

async function main(): Promise<number> {
  const versionId = process.argv[2];
  if (!versionId) {
    console.error("usage: rollout-guard.ts <version-id>");
    return 2;
  }
  const intervalMs = Number(process.env.GUARD_INTERVAL_MS ?? 60_000);
  return runGuard(parseRounds(process.env.GUARD_ROUNDS), intervalMs, fetchSample, versionId);
}

if (process.argv[1]?.endsWith("rollout-guard.ts")) process.exit(await main());
