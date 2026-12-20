/**
 * Local dev: API on :8787 (Hono via @hono/node-server) + Vite UI on :5173 (proxies /api).
 * Usage: pnpm dev   → open http://localhost:5173
 */
import { serve } from "@hono/node-server";
import { existsSync } from "node:fs";
import { createServer } from "vite";

if (existsSync(".env")) process.loadEnvFile(".env"); // optional ANTHROPIC_API_KEY for local runs
const { app } = await import("../src/server");

const API_PORT = Number(process.env.API_PORT ?? 8787);

serve({ fetch: app.fetch, port: API_PORT }, (info) => {
  console.log(`API  → http://localhost:${info.port}/api/health`);
});

const vite = await createServer({ configFile: "vite.config.ts" });
await vite.listen();
vite.printUrls();
