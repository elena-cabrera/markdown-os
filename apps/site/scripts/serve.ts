/**
 * Serves dist/ the way Vercel does, for local checks: vercel.json redirects and headers,
 * clean URLs, 404.html and brotli. The analytics scripts answer with an empty script.
 *
 *   PORT=4173 node scripts/serve.ts
 */
import { readFile, stat } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync } from "node:zlib";

interface VercelConfig {
  cleanUrls?: boolean;
  redirects?: { source: string; destination: string; permanent?: boolean }[];
  headers?: { source: string; headers: { key: string; value: string }[] }[];
}

const siteDir = fileURLToPath(new URL("..", import.meta.url));
const root = join(siteDir, "dist");
const config = JSON.parse(
  await readFile(join(siteDir, "../../vercel.json"), "utf8"),
) as VercelConfig;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".png": "image/png",
  ".avif": "image/avif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
};
const COMPRESSIBLE = new Set([".html", ".css", ".js", ".json", ".svg", ".xml", ".txt"]);

/** vercel.json sources use path-to-regexp; this site only needs literals and `(.*)`. */
function pattern(source: string): RegExp {
  const literal = source.split("(.*)").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${literal.join("(.*)")}$`);
}

const redirects = (config.redirects ?? []).map((rule) => ({
  ...rule,
  match: pattern(rule.source),
}));
const headerRules = (config.headers ?? []).map((rule) => ({
  ...rule,
  match: pattern(rule.source),
}));

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() ?? false;
}

/** The file a clean URL stands for, or null. */
async function resolve(pathname: string): Promise<string | null> {
  const path = normalize(join(root, decodeURIComponent(pathname)));
  if (!path.startsWith(root)) return null;
  const candidates = pathname.endsWith("/")
    ? [join(path, "index.html")]
    : [path, `${path}.html`, join(path, "index.html")];
  for (const candidate of candidates) if (await isFile(candidate)) return candidate;
  return null;
}

function send(
  response: ServerResponse,
  status: number,
  body: Buffer,
  type: string,
  brotli: boolean,
): void {
  if (brotli) {
    response.setHeader("content-encoding", "br");
    response.setHeader("vary", "accept-encoding");
  }
  response.writeHead(status, { "content-type": type });
  response.end(brotli ? brotliCompressSync(body) : body);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  const { pathname } = url;
  for (const rule of headerRules) {
    if (rule.match.test(pathname))
      for (const { key, value } of rule.headers) response.setHeader(key, value);
  }
  if (!response.hasHeader("cache-control")) {
    response.setHeader("cache-control", "public, max-age=0, must-revalidate");
  }
  if (pathname.startsWith("/_vercel/")) {
    response.writeHead(request.method === "GET" ? 200 : 204, { "content-type": "text/javascript" });
    response.end();
    return;
  }
  const redirect = redirects.find((rule) => rule.match.test(pathname));
  const clean = config.cleanUrls && /(\/index)?\.html$/.test(pathname);
  if (redirect || clean) {
    const target = redirect?.destination ?? (pathname.replace(/(\/index)?\.html$/, "") || "/");
    response.writeHead(redirect && !redirect.permanent ? 307 : 308, {
      location: target + url.search,
    });
    response.end();
    return;
  }
  const brotli = /\bbr\b/.test(String(request.headers["accept-encoding"]));
  const file = await resolve(pathname);
  if (!file) {
    send(response, 404, await readFile(join(root, "404.html")), TYPES[".html"] ?? "", brotli);
    return;
  }
  const type = extname(file);
  send(
    response,
    200,
    await readFile(file),
    TYPES[type] ?? "application/octet-stream",
    brotli && COMPRESSIBLE.has(type),
  );
});

const port = Number(process.env.PORT ?? 4173);
server.listen(port, "127.0.0.1", () => console.log(`Serving ${root} at http://127.0.0.1:${port}`));
