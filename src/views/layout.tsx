// Copyright 1822 LACROSSE LLC
// The one page shell. SEC6: this is the only file allowed to use the raw HTML helper.
import type { Child } from "hono/jsx";
import { raw } from "hono/utils/html";
import baseCss from "../styles/base.css";
import { type ThemeInput, themeStyle } from "./theme.ts";

export type LayoutProps = {
  title: string;
  description: string;
  nonce: string;
  /** Organization colours. Omit for the LAXCAL default in base.css. */
  theme?: ThemeInput;
  /** Absolute URL of the organization logo, when one exists (P1). */
  ogImage?: string;
  children?: Child;
};

function Layout({ title, description, nonce, theme, ogImage, children }: LayoutProps) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        {ogImage ? <meta property="og:image" content={ogImage} /> : null}
        {/* Static file from the repo, so raw is safe. */}
        <style nonce={nonce}>{raw(baseCss)}</style>
        {/* themeStyle only returns validated #rrggbb values. */}
        {theme ? <style nonce={nonce}>{raw(themeStyle(theme))}</style> : null}
      </head>
      <body>
        <main>{children}</main>
        {/* D11 */}
        <footer>
          <a href="/">Powered by LAXCAL</a>
        </footer>
      </body>
    </html>
  );
}

/** A complete HTML document. */
export function renderPage(props: LayoutProps): string {
  return `<!doctype html>${(<Layout {...props} />).toString()}`;
}
