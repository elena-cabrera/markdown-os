import { createHash } from "node:crypto";

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;

/** `'sha256-…'` for each inline script the browser would run. JSON-LD and other data blocks are not scripts. */
export function inlineScriptHashes(page: string): string[] {
  return [...page.matchAll(SCRIPT)]
    .filter(([, attributes = ""]) => {
      if (/\bsrc\s*=/.test(attributes)) return false;
      const type = /\btype\s*=\s*"([^"]*)"/.exec(attributes)?.[1];
      return !type || type === "module" || /javascript/.test(type);
    })
    .map(([, , body = ""]) => body)
    .filter((body) => body.trim() !== "")
    .map((body) => `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
}

interface VercelConfig {
  headers?: { source: string; headers: { key: string; value: string }[] }[];
}

/** The Content-Security-Policy that vercel.json sends with every path. */
export function sitePolicy(config: VercelConfig): string {
  const rule = config.headers?.find((entry) => entry.source === "/(.*)");
  const policy = rule?.headers.find((header) => header.key === "Content-Security-Policy")?.value;
  if (!policy) throw new Error('vercel.json has no Content-Security-Policy for "/(.*)"');
  return policy;
}

/** Hashes of `pages` (path to HTML) that the policy's script-src does not allow. */
export function missingHashes(policy: string, pages: Record<string, string>): string[] {
  const scriptSrc = policy
    .split(";")
    .map((directive) => directive.trim().split(/\s+/))
    .find(([name]) => name === "script-src");
  const allowed = new Set(scriptSrc?.slice(1));
  return Object.entries(pages).flatMap(([path, page]) =>
    inlineScriptHashes(page)
      .filter((hash) => !allowed.has(hash))
      .map((hash) => `${hash} (inline script in ${path})`),
  );
}
