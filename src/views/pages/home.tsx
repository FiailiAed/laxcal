// Copyright 1822 LACROSSE LLC
import { renderPage } from "../layout.tsx";

export function homePage(nonce: string): string {
  return renderPage({
    nonce,
    title: "LAXCAL: booking for lacrosse training",
    description: "LAXCAL is free booking software for lacrosse training companies.",
    children: (
      <>
        <h1>LAXCAL</h1>
        <p>LAXCAL is free booking software for lacrosse training companies.</p>
        <p>
          <a class="button" href="/login">
            Sign in
          </a>
        </p>
      </>
    ),
  });
}
