// Copyright 1822 LACROSSE LLC
// GET /login (PLAN 9.1): a link that starts Google sign-in. Static: no D1, no Google (C7).
import { Notice } from "../components/notice.tsx";
import { renderPage } from "../layout.tsx";

/** Fixed messages for /login?error=. Unknown codes show nothing; nothing from the URL is echoed. */
export const LOGIN_ERRORS = {
  failed: "Sign-in did not finish. Please try again.",
  cancelled: "Sign-in was cancelled.",
} as const;

export type LoginError = keyof typeof LOGIN_ERRORS;

export function loginPage(nonce: string, error?: LoginError): string {
  return renderPage({
    nonce,
    title: "Sign in | LAXCAL",
    description: "Sign in to LAXCAL with your Google account.",
    children: (
      <>
        <h1>Sign in</h1>
        {error ? <Notice kind="error" message={LOGIN_ERRORS[error]} /> : null}
        <p>Trainers sign in with their Google account.</p>
        <p>
          <a class="button" href="/auth/google/start">
            Sign in with Google
          </a>
        </p>
      </>
    ),
  });
}
