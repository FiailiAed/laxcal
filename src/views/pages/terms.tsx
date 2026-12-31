// Copyright 1822 LACROSSE LLC
import { renderPage } from "../layout.tsx";

export function termsPage(nonce: string): string {
  return renderPage({
    nonce,
    title: "Terms | LAXCAL",
    description: "LAXCAL terms page.",
    children: (
      <>
        <h1>Terms</h1>
        {/* O5: legal text comes from Savacool & Sons. Do not draft it here. */}
        <p>[[LEGAL: terms]]</p>
      </>
    ),
  });
}
