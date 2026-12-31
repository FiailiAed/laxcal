// Copyright 1822 LACROSSE LLC
import { renderPage } from "../layout.tsx";

export function privacyPage(nonce: string): string {
  return renderPage({
    nonce,
    title: "Privacy | LAXCAL",
    description: "LAXCAL privacy page.",
    children: (
      <>
        <h1>Privacy</h1>
        {/* O5: legal text comes from Savacool & Sons. Do not draft it here. */}
        <p>[[LEGAL: privacy]]</p>
      </>
    ),
  });
}
