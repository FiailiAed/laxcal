// Copyright 1822 LACROSSE LLC
// Pieces shared by the /app setup pages.
import type { Child } from "hono/jsx";
import { Notice } from "../components/notice.tsx";
import { Pager } from "../components/pager.tsx";
import { renderPage } from "../layout.tsx";

export type Values = Record<string, string>;
export type FieldErrors = Partial<Record<string, string>>;

/** One submitted (or stored) form: its values, errors and any message about the whole form. */
export type FormState = { values: Values; errors: FieldErrors; message?: string };

export const ROWS = 20;

/**
 * A long name cut short for lists, so 20 rows of any text stay within the page budget (C1). The
 * edit page shows it in full.
 */
export function short(text: string): string {
  const chars = Array.from(text);
  return chars.length > 40 ? `${chars.slice(0, 39).join("")}…` : text;
}

export type PageInfo = { page: number; hasNext: boolean; href: (page: number) => string };

export function Pages({ page, hasNext, href }: PageInfo) {
  if (page === 1 && !hasNext) return null;
  return (
    <Pager
      current={`Page ${page}`}
      currentHref={href(page)}
      previousHref={page > 1 ? href(page - 1) : undefined}
      nextHref={hasNext ? href(page + 1) : undefined}
    />
  );
}

/** Says a re-rendered form was not saved, at the top where it is seen without scrolling. */
export function FormNotice({ form }: { form?: FormState }) {
  if (!form) return null;
  const message = form.message ?? "Not saved. Check the marked fields.";
  return <Notice kind="error" message={message} />;
}

export function appPage(nonce: string, title: string, children: Child): string {
  return renderPage({
    nonce,
    title: `${title} | LAXCAL`,
    description: "Your LAXCAL setup.",
    children: (
      <>
        <nav aria-label="Setup">
          <a href="/app">Home</a> <a href="/app/sessions">Session types</a>{" "}
          <a href="/app/hours">Hours</a>
        </nav>
        <h1>{title}</h1>
        {children}
      </>
    ),
  });
}
