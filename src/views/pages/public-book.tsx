// Copyright 1822 LACROSSE LLC
// GET /{org}/{session}/book?start= (PLAN 9.1): the chosen time, price, cancel policy and the
// booker form. The form posts with a signed form token (P5, src/platform/form-token.ts) and has a
// honeypot field (SEC5). Legal wording is a placeholder (O5).
import { Field } from "../components/field.tsx";
import { Notice } from "../components/notice.tsx";
import { bookerPage, type OrgView, price } from "./public-parts.tsx";
import type { SessionView } from "./public-session.tsx";

export type BookForm = {
  values: { name: string; email: string; phone: string; athlete: string };
  errors: Partial<Record<"name" | "email" | "phone" | "athlete", string>>;
};

export type BookPageProps = {
  org: OrgView & { cancelCutoffHours: number };
  session: SessionView & { locationAddress: string | null };
  startAt: number;
  /** "Monday, January 7, 2030, 8:00 AM EST" */
  when: string;
  formToken: string;
  form?: BookForm;
  notice?: string;
};

export function bookPage(nonce: string, p: BookPageProps): string {
  const s = p.session;
  const base = `/${p.org.slug}/${s.slug}`;
  const v = p.form?.values;
  const e = p.form?.errors ?? {};
  return bookerPage(
    nonce,
    p.org,
    `Book ${s.name} | ${p.org.name}`,
    `Book ${s.name} with ${p.org.name}.`,
    <>
      <p>
        <a href={base}>Choose another time</a>
      </p>
      <h1>Book {s.name}</h1>
      {p.notice ? <Notice kind="error" message={p.notice} /> : null}
      <p>
        <strong>When:</strong> {p.when}
      </p>
      <p>
        <strong>Length:</strong> {s.minutes} min
      </p>
      {s.locationName ? (
        <p>
          <strong>Where:</strong> {s.locationName}
          {s.locationAddress ? `, ${s.locationAddress}` : null}
        </p>
      ) : null}
      <p>
        <strong>Price:</strong> {price(s.priceCents, s.currency)}
      </p>
      <h2>Cancel policy</h2>
      <p>[[LEGAL: cancel policy]]</p>
      <p>Cancel cutoff: {p.org.cancelCutoffHours} hours before the start.</p>
      <h2>Your details</h2>
      <form method="post" action={`${base}/book`}>
        <input type="hidden" name="start" value={String(p.startAt)} />
        <input type="hidden" name="_token" value={p.formToken} />
        <Field
          id="name"
          name="name"
          label="Your name"
          value={v?.name}
          error={e.name}
          required
          autocomplete="name"
        />
        <Field
          id="email"
          name="email"
          label="Email"
          type="email"
          value={v?.email}
          error={e.email}
          required
          autocomplete="email"
        />
        <Field
          id="phone"
          name="phone"
          label="Phone (optional)"
          type="tel"
          value={v?.phone}
          error={e.phone}
          autocomplete="tel"
        />
        <Field
          id="athlete"
          name="athlete"
          label="Athlete's first name"
          value={v?.athlete}
          error={e.athlete}
          required
          autocomplete="off"
        />
        {/* SEC5 honeypot: off screen and hidden from assistive technology; people leave it empty. */}
        <div class="hp" aria-hidden="true">
          <label for="website">Leave this field empty</label>
          <input id="website" name="website" type="text" tabindex={-1} autocomplete="off" />
        </div>
        <p>[[LEGAL: booking consent]]</p>
        <button type="submit">Book this time</button>
      </form>
    </>,
  );
}
