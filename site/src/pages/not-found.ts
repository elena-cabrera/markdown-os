import { html } from "../html.ts";
import { page, type Site } from "../layout.ts";
import { WEB_APP_PATH } from "../product.ts";

export function notFound(site: Site): string {
  const main = html`<section class="wrap missing" aria-labelledby="title">
<h1 id="title">There is no page here</h1>
<p>The address may be mistyped, or the page has moved. Try the <a href="/">home page</a>, the <a href="/downloads">downloads</a> or the <a href="${WEB_APP_PATH}">web app</a>.</p>
</section>`;
  return page(
    site,
    {
      path: "/404",
      title: "Page not found | markdown-os",
      description: "This page does not exist.",
      noindex: true,
    },
    main,
  );
}
