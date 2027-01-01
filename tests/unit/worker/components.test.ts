// Copyright 1822 LACROSSE LLC
// AC-2.4: one fixture per component, asserting escaped output and accessible markup.
import { expect, it } from "vitest";
import { Button } from "../../../src/views/components/button.tsx";
import { DayList } from "../../../src/views/components/day-list.tsx";
import { Field } from "../../../src/views/components/field.tsx";
import { Notice } from "../../../src/views/components/notice.tsx";
import { Pager } from "../../../src/views/components/pager.tsx";
import { TimeLink } from "../../../src/views/components/time-link.tsx";
import { WeekCell } from "../../../src/views/components/week-cell.tsx";
import { renderPage } from "../../../src/views/layout.tsx";

const EVIL = `"><script>x</script>&'`;
const html = (node: unknown) => String(node);
const safe = (out: string) => {
  expect(out).not.toContain("<script>");
  expect(out).not.toContain(`"><`.concat("script"));
  expect(out).toContain("&lt;script&gt;");
};

it("button", () => {
  expect(html(Button({ label: "Book" }))).toBe('<button type="submit">Book</button>');
  safe(html(Button({ label: EVIL, name: EVIL, value: EVIL })));
});

it("field ties label, hint and error to the input", () => {
  const out = html(
    Field({ id: "email", name: "email", label: "Email", type: "email", required: true }),
  );
  expect(out).toContain('<label for="email">Email</label>');
  expect(out).toContain('id="email"');
  expect(out).toContain('type="email"');
  expect(out).toContain("required");
  expect(out).not.toContain("aria-invalid");
  expect(out).not.toContain("aria-describedby");

  const bad = html(Field({ id: "n", name: "n", label: "Name", hint: "Full", error: "Required" }));
  expect(bad).toContain('aria-describedby="n-hint n-error"');
  expect(bad).toContain('aria-invalid="true"');
  expect(bad).toContain('id="n-hint"');
  expect(bad).toContain('id="n-error"');
  safe(html(Field({ id: "x", name: "x", label: EVIL, value: EVIL, hint: EVIL, error: EVIL })));
});

it("notice", () => {
  expect(html(Notice({ message: "Saved" }))).toBe('<p class="notice" role="status">Saved</p>');
  expect(html(Notice({ message: "No", kind: "error" }))).toContain('role="alert"');
  safe(html(Notice({ message: EVIL })));
});

it("time link shows the time zone (P4)", () => {
  expect(html(TimeLink({ href: "/a?b=1&c=2", time: "4:00 PM", tz: "EDT" }))).toBe(
    '<a class="time" href="/a?b=1&amp;c=2">4:00 PM EDT</a>',
  );
  safe(html(TimeLink({ href: EVIL, time: EVIL, tz: EVIL })));
  // WP7: a time with several places can say how many are left.
  expect(html(TimeLink({ href: "/a", time: "4:00 PM", tz: "EDT", note: "3 left" }))).toBe(
    '<a class="time" href="/a">4:00 PM EDT, 3 left</a>',
  );
  safe(html(TimeLink({ href: "/a", time: "4:00 PM", tz: "EDT", note: EVIL })));
});

it("day list groups time links under a day heading", () => {
  const out = html(
    DayList({
      days: [
        { heading: "Sat, Oct 31", times: [{ href: "/1", time: "1:00 AM", tz: "EDT" }] },
        { heading: "Sun, Nov 1", times: [{ href: "/2", time: "1:00 AM", tz: "EST" }] },
      ],
    }),
  );
  expect(out).toContain("<h2>Sat, Oct 31</h2>");
  expect(out).toContain(">1:00 AM EDT</a>");
  expect(out).toContain(">1:00 AM EST</a>");
  expect(out.match(/<li>/g)).toHaveLength(2);
  safe(html(DayList({ days: [{ heading: EVIL, times: [] }] })));
});

it("week cell says what it is in text", () => {
  const open = html(
    WeekCell({ kind: "open", time: "4:00 PM", tz: "EDT", label: "Open", href: "/s" }),
  );
  expect(open).toBe('<a class="cell cell-open" href="/s">4:00 PM EDT Open</a>');
  const busy = html(WeekCell({ kind: "busy", time: "5:00 PM", tz: "EDT", label: "Dentist" }));
  expect(busy).toBe('<span class="cell cell-busy">5:00 PM EDT Dentist</span>');
  safe(html(WeekCell({ kind: "booked", time: "1", tz: "EDT", label: EVIL })));
});

it("pager marks the current page", () => {
  const out = html(Pager({ current: "Page 2", currentHref: "?page=2", nextHref: "?page=3" }));
  expect(out).toContain('<nav aria-label="Pages">');
  expect(out).toContain('<a href="?page=2" aria-current="page">Page 2</a>');
  expect(out).toContain('rel="next">Next</a>');
  expect(out).not.toContain("Previous");
  safe(html(Pager({ current: EVIL, currentHref: EVIL, previousHref: EVIL })));
});

it("layout escapes its props and adds theme and og:image only when given", () => {
  const plain = renderPage({ nonce: "n1", title: EVIL, description: EVIL, children: EVIL });
  expect(plain.startsWith('<!doctype html><html lang="en">')).toBe(true);
  safe(plain);
  expect(plain.match(/<style nonce="n1">/g)).toHaveLength(1);
  expect(plain).not.toContain("og:image");

  const themed = renderPage({
    nonce: "n2",
    title: "t",
    description: "d",
    ogImage: "https://example.test/logo.png",
    theme: { theme_primary: "#1BB1A7", theme_bg: "#FFFFF9", theme_text: "#001822" },
  });
  expect(themed).toContain(
    '<style nonce="n2">:root{--primary:#1bb1a7;--bg:#fffff9;--text:#001822}</style></head>',
  );
  expect(themed).toContain('<meta property="og:image" content="https://example.test/logo.png"/>');
});
