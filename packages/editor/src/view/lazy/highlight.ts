import type { HLJSApi } from "highlight.js";
import type { LanguageName } from "../languages.ts";
import { loadLanguage, withEmbedded } from "./languages.ts";

/** A highlighted range of a code block's text, with highlight.js class names. */
export interface Token {
  from: number;
  to: number;
  className: string;
}

let core: Promise<HLJSApi> | null = null;
const registered = new Map<LanguageName, Promise<void>>();

/** highlight.js core with `name`, and what its code can hold, registered. All load on first use. */
async function highlighterFor(name: LanguageName): Promise<HLJSApi> {
  core ??= import("highlight.js/lib/core").then((module) => module.default);
  const hljs = core;
  await Promise.all(
    withEmbedded(name).map((language) => {
      let ready = registered.get(language);
      if (!ready) {
        ready = Promise.all([hljs, loadLanguage(language)]).then(([api, grammar]) =>
          api.registerLanguage(language, grammar),
        );
        registered.set(language, ready);
      }
      return ready;
    }),
  );
  return hljs;
}

/** Highlight `code` as language `name` (a canonical name from `languageName`). */
export async function highlightCode(code: string, name: LanguageName): Promise<Token[]> {
  const hljs = await highlighterFor(name);
  return tokensFromHtml(hljs.highlight(code, { language: name, ignoreIllegals: true }).value);
}

/** Highlighted HTML, for the static print copy. */
export async function highlightHtml(code: string, name: LanguageName): Promise<string> {
  const hljs = await highlighterFor(name);
  return hljs.highlight(code, { language: name, ignoreIllegals: true }).value;
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'" };
const htmlToken = /<span class="([^"]*)">|<\/span>|&(amp|lt|gt|quot|#x27);|[^<&]+/g;

/** Turn highlight.js HTML into text ranges, each with the class of its innermost span. */
export function tokensFromHtml(html: string): Token[] {
  const tokens: Token[] = [];
  const stack: string[] = [];
  let offset = 0;
  for (const match of html.matchAll(htmlToken)) {
    if (match[1] !== undefined) {
      stack.push(match[1]);
      continue;
    }
    if (match[0] === "</span>") {
      stack.pop();
      continue;
    }
    const length = match[2] ? (entities[match[2]] ?? "").length : match[0].length;
    const className = stack.at(-1);
    if (className) {
      const last = tokens.at(-1);
      if (last && last.to === offset && last.className === className) last.to += length;
      else tokens.push({ from: offset, to: offset + length, className });
    }
    offset += length;
  }
  return tokens;
}
