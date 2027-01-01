// Copyright 1822 LACROSSE LLC
// GET /{org} (PLAN 9.1): the organization's active session types, 20 per page (C9).
import { Pager } from "../components/pager.tsx";
import { bookerPage, type OrgView, summary } from "./public-parts.tsx";

export type OrgPageType = {
  slug: string;
  name: string;
  minutes: number;
  priceCents: number;
  currency: string;
  locationName: string | null;
};

export type OrgPageProps = {
  org: OrgView;
  types: OrgPageType[];
  page: number;
  hasNext: boolean;
};

export function orgPage(nonce: string, p: OrgPageProps): string {
  const base = `/${p.org.slug}`;
  const href = (n: number) => (n === 1 ? base : `${base}?page=${n}`);
  return bookerPage(
    nonce,
    p.org,
    `${p.org.name} | Book a session`,
    `Book a training session with ${p.org.name}.`,
    <>
      <h1>{p.org.name}</h1>
      <h2>Sessions</h2>
      {p.types.length === 0 ? (
        <p>No sessions are open for booking right now.</p>
      ) : (
        <ul>
          {p.types.map((t) => (
            <li>
              <a href={`${base}/${t.slug}`}>{t.name}</a>: {summary(t)}
            </li>
          ))}
        </ul>
      )}
      {p.page > 1 || p.hasNext ? (
        <Pager
          current={`Page ${p.page}`}
          currentHref={href(p.page)}
          previousHref={p.page > 1 ? href(p.page - 1) : undefined}
          nextHref={p.hasNext ? href(p.page + 1) : undefined}
        />
      ) : null}
    </>,
  );
}
