import { Hono } from "hono";
import { cors } from "hono/cors";
import { CASE_LIBRARY } from "./cases/library";
import { decide, ENGINE_VERSION } from "./engine/decide";

const HARD_LIMIT_MS = 25_000; // judges allow 30 s per request

async function decideWithDeadline(body: unknown) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Awaited<ReturnType<typeof decide>>>((resolve) => {
    timer = setTimeout(async () => resolve(await decide(body, { llm: null })), HARD_LIMIT_MS);
  });
  try {
    return await Promise.race([decide(body), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export const app = new Hono();
app.use("/api/*", cors());
// Indented JSON with an explicit charset, so answers are readable in a terminal (PowerShell 5.1 assumes Latin-1 otherwise).
app.use("/api/*", async (c, next) => {
  await next();
  if (!c.res.headers.get("content-type")?.startsWith("application/json")) return;
  const text = JSON.stringify(await c.res.json(), null, 2);
  const headers = new Headers(c.res.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.delete("content-length");
  c.res = new Response(`${text}\n`, { status: c.res.status, headers });
});

app.get("/api/health", (c) =>
  c.json({
    status: "ok",
    engine: ENGINE_VERSION,
    llm_enabled: Boolean(process.env.ANTHROPIC_API_KEY),
    endpoints: ["POST /api/deception-challenge", "POST /api/decide", "GET /api/cases", "GET /api/health"],
  }),
);

app.get("/api/cases", (c) => c.json(CASE_LIBRARY));

const handler = async (c: import("hono").Context) => {
  let body: unknown;
  try {
    const text = await c.req.text();
    body = text.trim() ? JSON.parse(text) : {};
  } catch {
    return c.json(await decide({ case_id: "UNKNOWN", __invalid_json: true }, { llm: null }), 200);
  }
  // batch support: an array of cases, or { cases: [...] }
  const batch = Array.isArray(body) ? body : body && typeof body === "object" && Array.isArray((body as { cases?: unknown }).cases) ? (body as { cases: unknown[] }).cases : null;
  if (batch) {
    const results = await Promise.all(batch.slice(0, 100).map((b) => decideWithDeadline(b)));
    return c.json(results, 200);
  }
  return c.json(await decideWithDeadline(body), 200);
};

for (const path of ["/api/deception-challenge", "/api/deception", "/api/decide", "/api/evaluate", "/api/case", "/api/cases/decide", "/api"]) {
  app.post(path, handler);
}

app.notFound((c) => c.json({ error: "not found", hint: "POST case JSON to /api/deception-challenge" }, 404));
app.onError((err, c) => c.json({ error: "internal", message: err.message.slice(0, 200) }, 500));
