// Copyright 1822 LACROSSE LLC
// GET /app: a signed-in placeholder. The week view replaces it in WP10.
import { SignOut } from "../components/sign-out.tsx";
import { renderPage } from "../layout.tsx";

export function appHomePage(nonce: string, csrf: string, orgName: string): string {
  return renderPage({
    nonce,
    title: `${orgName} | LAXCAL`,
    description: "Your LAXCAL organization.",
    children: (
      <>
        <h1>{orgName}</h1>
        <p>You are signed in.</p>
        <ul>
          <li>
            <a href="/app/sessions">Session types</a>
          </li>
          <li>
            <a href="/app/hours">Hours</a>
          </li>
        </ul>
        <SignOut csrf={csrf} />
      </>
    ),
  });
}
