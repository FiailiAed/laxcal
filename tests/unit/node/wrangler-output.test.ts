// Copyright 1822 LACROSSE LLC
import { expect, it } from "vitest";
import { deployUrl, firstVersionId, uploadId } from "../../../scripts/wrangler-output.ts";

it("reads the last version-upload id", () => {
  const nd = [
    JSON.stringify({ type: "wrangler-session" }),
    JSON.stringify({ type: "version-upload", version_id: "aaa" }),
    JSON.stringify({ type: "version-upload", version_id: "bbb" }),
  ].join("\n");
  expect(uploadId(nd)).toBe("bbb");
  expect(() => uploadId("")).toThrow();
});
it("finds a nested version id", () => {
  expect(firstVersionId({ versions: [{ version_id: "x", percentage: 100 }] })).toBe("x");
  expect(firstVersionId({})).toBeUndefined();
});

it("reads a string percentage as a number", () => {
  const status = {
    versions: [
      { version_id: "small", percentage: "10" },
      { version_id: "big", percentage: "90" },
    ],
  };
  expect(firstVersionId(status)).toBe("big");
  // Mixed: "90" must beat 10, not be read as 0.
  expect(
    firstVersionId({
      versions: [
        { version_id: "small", percentage: 10 },
        { version_id: "big", percentage: "90" },
      ],
    }),
  ).toBe("big");
});

it("throws on a missing or non-numeric percentage", () => {
  for (const percentage of [undefined, null, "", "ninety", "90%", true, {}, Number.NaN]) {
    const status = {
      versions: [
        { version_id: "a", percentage: 10 },
        { version_id: "b", ...(percentage === undefined ? {} : { percentage }) },
      ],
    };
    expect(() => firstVersionId(status), JSON.stringify(percentage)).toThrow(/percentage/);
  }
});

it("rollback target is the version with the highest percentage, not the first", () => {
  const status = {
    versions: [
      { version_id: "small", percentage: 10 },
      { version_id: "big", percentage: 90 },
    ],
  };
  expect(firstVersionId(status)).toBe("big");
});

const deployLine = (targets: unknown) =>
  JSON.stringify({ type: "deploy", version: 1, worker_name: "laxcal-staging", targets });

it("reads the workers.dev URL of the last deploy entry (D22)", () => {
  const nd = [
    JSON.stringify({ type: "wrangler-session" }),
    deployLine(["https://old.example.workers.dev"]),
    deployLine(["https://laxcal-staging.acme.workers.dev", "schedule: */5 * * * *"]),
  ].join("\n");
  expect(deployUrl(nd)).toBe("https://laxcal-staging.acme.workers.dev");
});

it("fails closed when the deploy output has no URL", () => {
  expect(() => deployUrl("")).toThrow(/no deploy entry/);
  expect(() => deployUrl(JSON.stringify({ type: "version-upload", version_id: "a" }))).toThrow(
    /no deploy entry/,
  );
  expect(() => deployUrl(deployLine(undefined))).toThrow(/workers\.dev/);
  expect(() => deployUrl(deployLine([]))).toThrow(/workers\.dev/);
});

it("rejects URLs that are not https workers.dev", () => {
  for (const t of [
    "staging.laxcal.co",
    "https://staging.laxcal.co",
    "http://laxcal-staging.acme.workers.dev",
    "https://workers.dev.evil.example",
    "https://evilworkers.dev",
    "laxcal-staging.acme.workers.dev",
  ]) {
    expect(() => deployUrl(deployLine([t])), t).toThrow(/workers\.dev/);
  }
});
