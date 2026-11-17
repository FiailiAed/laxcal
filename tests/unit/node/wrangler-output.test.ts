// Copyright 1822 LACROSSE LLC
import { expect, it } from "vitest";
import { firstVersionId, uploadId } from "../../../scripts/wrangler-output.ts";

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
  expect(firstVersionId({ versions: [{ version_id: "x" }] })).toBe("x");
  expect(firstVersionId({})).toBeUndefined();
});
