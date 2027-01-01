// Copyright 1822 LACROSSE LLC
// P5 and SEC5 helpers for the anonymous booking form: the signed form token, the cross-site check
// and the client network key. (The routes that use them are tested in the Workers tests.)
import { describe, expect, it } from "vitest";
import {
  checkFormToken,
  crossSite,
  FORM_TOKEN_SECONDS,
  issueFormToken,
} from "../../../src/platform/form-token.ts";
import {
  clientIp,
  DEV_PLACEHOLDER_KEY,
  networkHashes,
  networkOf,
  usableKey,
  wideNetworkOf,
} from "../../../src/platform/rate-limit.ts";

const KEY = "test-key-0123456789abcdef"; // gitleaks:allow (test value, not a secret)
const B = { orgId: "org1", sessionTypeId: "st1", startAt: 1_894_021_200 };
const NOW = 1_800_000_000;

describe("P5: the booking form token", () => {
  it("is accepted for exactly its organization, session type and start, for one hour", async () => {
    const token = await issueFormToken(KEY, B, NOW);
    expect(token).toMatch(/^1800000000\.[A-Za-z0-9_-]{43}$/);
    expect(await checkFormToken(KEY, token, B, NOW)).toBe(true);
    expect(await checkFormToken(KEY, token, B, NOW + FORM_TOKEN_SECONDS)).toBe(true);
    expect(await checkFormToken(KEY, token, B, NOW + FORM_TOKEN_SECONDS + 1)).toBe(false);
    for (const other of [
      { ...B, orgId: "org2" },
      { ...B, sessionTypeId: "st2" },
      { ...B, startAt: B.startAt + 900 },
    ])
      expect(await checkFormToken(KEY, token, other, NOW)).toBe(false);
    expect(await checkFormToken("another-key-0123456789", token, B, NOW)).toBe(false); // gitleaks:allow
  });

  it("refuses tokens from the future, edited, malformed or missing", async () => {
    const future = await issueFormToken(KEY, B, NOW + 61);
    expect(await checkFormToken(KEY, future, B, NOW)).toBe(false);
    const soon = await issueFormToken(KEY, B, NOW + 60);
    expect(await checkFormToken(KEY, soon, B, NOW)).toBe(true);
    const token = await issueFormToken(KEY, B, NOW);
    const [issued, mac = ""] = token.split(".");
    expect(await checkFormToken(KEY, `${Number(issued) + 1}.${mac}`, B, NOW)).toBe(false);
    const flipped = `${issued}.${mac[0] === "A" ? "B" : "A"}${mac.slice(1)}`;
    expect(await checkFormToken(KEY, flipped, B, NOW)).toBe(false);
    for (const bad of ["", "x", `${issued}.short`, `${issued}${mac}`, null, undefined, 7, ["a"]])
      expect(await checkFormToken(KEY, bad, B, NOW)).toBe(false);
  });

  it("crossSite: a post marked as coming from another site is refused", () => {
    const h = (o: Record<string, string>) => (n: string) => o[n];
    const url = "https://laxcal.co/org/s/book";
    expect(crossSite(h({}), url)).toBe(false);
    expect(crossSite(h({ Origin: "https://laxcal.co" }), url)).toBe(false);
    expect(crossSite(h({ "Sec-Fetch-Site": "same-origin" }), url)).toBe(false);
    expect(crossSite(h({ Origin: "https://evil.example" }), url)).toBe(true);
    expect(crossSite(h({ Origin: "null" }), url)).toBe(true);
    expect(crossSite(h({ "Sec-Fetch-Site": "cross-site" }), url)).toBe(true);
  });
});

describe("SEC5: the client network", () => {
  it("reads CF-Connecting-IP only", () => {
    const h = (o: Record<string, string>) => (n: string) => o[n];
    expect(clientIp(h({ "CF-Connecting-IP": " 192.0.2.1 " }))).toBe("192.0.2.1");
    expect(clientIp(h({ "X-Forwarded-For": "192.0.2.9" }))).toBe("unknown");
    expect(clientIp(h({ "CF-Connecting-IP": "" }))).toBe("unknown");
  });

  it("is the IPv4 address, or the /64 of an IPv6 address", () => {
    expect(networkOf("192.0.2.1")).toBe("192.0.2.1");
    expect(networkOf("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(networkOf("2001:DB8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(networkOf("2001:db8::")).toBe("2001:db8:0:0::/64");
    expect(networkOf("::1")).toBe("0:0:0:0::/64");
    // L2: an IPv4-mapped IPv6 address is the IPv4 address, in both its forms.
    expect(networkOf("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(networkOf("::FFFF:c000:201")).toBe("192.0.2.1");
    expect(networkOf("0:0:0:0:0:ffff:c000:201")).toBe("192.0.2.1");
    // Not mapped: ::ffff in another position, or a non-zero prefix.
    expect(networkOf("1::ffff:c000:201")).toBe("1:0:0:0::/64");
    expect(networkOf("64:ff9b:1:2::192.0.2.1")).toBe("64:ff9b:1:2::/64");
    // Not addresses: used as they are (they share one bucket each).
    for (const odd of [
      "unknown",
      "1::2::3",
      "1:2:3",
      "1:2:3:4:5:6:7:8:9",
      "g::1",
      "::ffff:1.2.3.999",
    ])
      expect(networkOf(odd)).toBe(odd);
  });

  it("the wide network is the /48 of an IPv6 address; an IPv4 address stays its own", () => {
    expect(wideNetworkOf("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1::/48");
    expect(wideNetworkOf("2001:db8:1:ffff::1")).toBe("2001:db8:1::/48");
    expect(wideNetworkOf("192.0.2.1")).toBe("192.0.2.1");
    expect(wideNetworkOf("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(wideNetworkOf("unknown")).toBe("unknown");
  });

  it("both are stored only as HMACs under the key, and differ from each other", async () => {
    const a = await networkHashes(KEY, "2001:db8:1:2::1");
    expect(a.narrow).toMatch(/^[0-9a-f]{64}$/);
    expect(a.wide).toMatch(/^[0-9a-f]{64}$/);
    expect(a.narrow).not.toBe(a.wide);
    expect(`${a.narrow}${a.wide}`).not.toContain("2001");
    expect(await networkHashes(KEY, "2001:db8:1:2::ffff")).toEqual(a);
    const other64 = await networkHashes(KEY, "2001:db8:1:3::1");
    expect(other64.narrow).not.toBe(a.narrow);
    expect(other64.wide).toBe(a.wide); // same /48
    expect((await networkHashes("another-key-0123456789", "2001:db8:1:2::1")).narrow).not.toBe(
      a.narrow,
    ); // gitleaks:allow
  });

  it("L5: keys under 32 characters are missing; the public placeholder works only locally", () => {
    const real = "k".repeat(43);
    expect(usableKey(undefined, "laxcal.co")).toBe(false);
    expect(usableKey("k".repeat(31), "localhost")).toBe(false);
    expect(usableKey(real, "laxcal.co")).toBe(true);
    expect(DEV_PLACEHOLDER_KEY.length).toBeGreaterThanOrEqual(32);
    for (const host of ["localhost", "127.0.0.1", "[::1]"])
      expect(usableKey(DEV_PLACEHOLDER_KEY, host)).toBe(true);
    for (const host of [
      "laxcal.co",
      "laxcal-staging.1822-lacrosse.workers.dev",
      "localhost.evil.example",
    ])
      expect(usableKey(DEV_PLACEHOLDER_KEY, host)).toBe(false);
    // Padded with whitespace, or inside a longer value, it is still the placeholder (review L4).
    for (const padded of [
      ` ${DEV_PLACEHOLDER_KEY} `,
      `${DEV_PLACEHOLDER_KEY}\n`,
      `\t${DEV_PLACEHOLDER_KEY}`,
      `x${DEV_PLACEHOLDER_KEY}x`,
    ]) {
      expect(usableKey(padded, "laxcal.co"), JSON.stringify(padded)).toBe(false);
      expect(usableKey(padded, "localhost")).toBe(true);
    }
  });
});
