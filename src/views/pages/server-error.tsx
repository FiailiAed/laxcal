// Copyright 1822 LACROSSE LLC
import { renderPage } from "../layout.tsx";

/** The 500 page. It says nothing about the error (SEC10). */
export function serverErrorPage(nonce: string): string {
  return renderPage({
    nonce,
    title: "Something went wrong | LAXCAL",
    description: "LAXCAL could not finish this request.",
    children: (
      <>
        <h1>Something went wrong</h1>
        <p>LAXCAL could not finish this request. Please try again.</p>
        <p>
          <a href="/">Go to the home page</a>
        </p>
      </>
    ),
  });
}
