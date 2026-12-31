// Copyright 1822 LACROSSE LLC
// The three static public pages (plan section 9.1).
import { type Context, Hono } from "hono";
import type { HeaderVariables } from "../../platform/headers.ts";
import { homePage } from "../../views/pages/home.tsx";
import { privacyPage } from "../../views/pages/privacy.tsx";
import { termsPage } from "../../views/pages/terms.tsx";

type AppContext = Context<{ Variables: HeaderVariables }>;

function page(render: (nonce: string) => string) {
  return (c: AppContext) => {
    const start = performance.now();
    const html = render(c.get("nonce"));
    c.set("renderMs", performance.now() - start);
    return c.html(html);
  };
}

export const staticPages = new Hono<{ Variables: HeaderVariables }>()
  .get("/", page(homePage))
  .get("/privacy", page(privacyPage))
  .get("/terms", page(termsPage));
