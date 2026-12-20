/**
 * Produces a Vercel Build Output API v3 bundle in .vercel/output:
 *   static/          ← the Vite UI (dist/)
 *   functions/api.func/index.mjs  ← the Hono app bundled with esbuild (Node runtime)
 *   config.json      ← routes: /api/* → function, everything else → SPA
 * The ANTHROPIC_API_KEY is read at runtime from the Vercel environment; it is never bundled.
 */
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = ".vercel/output";
const FN = join(OUT, "functions", "api.func");

if (!existsSync("dist/index.html")) throw new Error("dist/ missing: run `vite build` first");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(FN, { recursive: true });
cpSync("dist", join(OUT, "static"), { recursive: true });

await build({
  entryPoints: ["src/vercel-handler.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outfile: join(FN, "index.mjs"),
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  legalComments: "none",
  minify: false,
  sourcemap: false,
  logLevel: "warning",
});

writeFileSync(join(FN, "package.json"), JSON.stringify({ type: "module" }));
writeFileSync(
  join(FN, ".vc-config.json"),
  JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", maxDuration: 30, shouldAddHelpers: false, supportsResponseStreaming: false }, null, 2),
);

writeFileSync(
  join(OUT, "config.json"),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "^/api(?:/.*)?$", dest: "/api", headers: { "cache-control": "no-store" } },
        { handle: "filesystem" },
        { src: "^/(.*)$", dest: "/index.html" },
      ],
    },
    null,
    2,
  ),
);

console.log(`Vercel output written to ${OUT}`);
