/**
 * Serves the built .vercel/output exactly as Vercel would route it, for a local pre-deploy check:
 *   pnpm build && pnpm exec tsx scripts/serve-output.ts   → http://localhost:4173
 * /api/* → the bundled function (functions/api.func/index.mjs), files → static/, else → index.html
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const OUT = resolve(".vercel/output");
const PORT = Number(process.env.PORT ?? 4173);
const fnUrl = pathToFileURL(join(OUT, "functions/api.func/index.mjs")).href;
const fn = (await import(fnUrl)) as { default: (req: unknown, res: unknown) => void };

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (/^\/api(\/|$)/.test(url.pathname)) return fn.default(req, res);
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
  let file = join(OUT, "static", rel);
  if (!file.startsWith(join(OUT, "static")) || !existsSync(file) || statSync(file).isDirectory()) file = join(OUT, "static", "index.html");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(PORT, () => console.log(`Serving .vercel/output on http://localhost:${PORT}`));
