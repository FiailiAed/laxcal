// Copyright 1822 LACROSSE LLC
// GET and POST /app/start, step 1: create the organization (AC-4.3). Works without JavaScript (C4).
import { Field } from "../components/field.tsx";
import { Notice } from "../components/notice.tsx";
import { SignOut } from "../components/sign-out.tsx";
import { renderPage } from "../layout.tsx";

export type StartValues = { name: string; slug: string; tz: string; consent: boolean };
export type StartErrors = Partial<Record<"name" | "slug" | "tz" | "form", string>>;

export const DEFAULT_TZ = "America/New_York";

export function appStartPage(
  nonce: string,
  csrf: string,
  values: StartValues = { name: "", slug: "", tz: DEFAULT_TZ, consent: false },
  errors: StartErrors = {},
): string {
  return renderPage({
    nonce,
    title: "Set up your organization | LAXCAL",
    description: "Create your LAXCAL organization.",
    children: (
      <>
        <h1>Set up your organization</h1>
        {errors.form ? <Notice kind="error" message={errors.form} /> : null}
        <form method="post" action="/app/start">
          <input type="hidden" name="_csrf" value={csrf} />
          <Field
            id="name"
            name="name"
            label="Organization name"
            value={values.name}
            error={errors.name}
            required
            autocomplete="organization"
          />
          <Field
            id="slug"
            name="slug"
            label="Link name"
            hint="Your booking page is laxcal.co/ and this name. 3 to 40 lower-case letters, digits or hyphens."
            value={values.slug}
            error={errors.slug}
            required
          />
          <Field
            id="tz"
            name="tz"
            label="Time zone"
            hint="For example America/New_York or America/Chicago."
            value={values.tz}
            error={errors.tz}
            required
          />
          <div class="field check">
            <input
              type="checkbox"
              id="consent"
              name="marketing_consent"
              value="1"
              checked={values.consent}
            />
            <label for="consent">[[LEGAL: marketing consent]]</label>
          </div>
          <button type="submit">Create organization</button>
        </form>
        <SignOut csrf={csrf} />
      </>
    ),
  });
}
