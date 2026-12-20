import { describe, expect, it } from "vitest";
import { ALL_PAIRED_CASES } from "../src/cases/library";
import { DecisionSchema } from "../src/engine/schemas";
import { app } from "../src/server";

delete process.env.ANTHROPIC_API_KEY; // API tests run the deterministic path

const post = (path: string, body: string, headers: Record<string, string> = { "content-type": "application/json" }) =>
  app.request(path, { method: "POST", body, headers });

describe("HTTP API", () => {
  it("GET /api/health", async () => {
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    const j = (await res.json()) as { status: string };
    expect(j.status).toBe("ok");
  });

  it("GET /api/cases returns the paired library", async () => {
    const res = await app.request("/api/cases");
    const j = (await res.json()) as { pairs: unknown[] };
    expect(j.pairs.length).toBeGreaterThanOrEqual(20);
  });

  const demo = ALL_PAIRED_CASES.find((c) => c.id === "P01-A")!;
  for (const path of ["/api/deception-challenge", "/api/deception", "/api/decide", "/api/evaluate", "/api"]) {
    it(`POST ${path} decides the demo case`, async () => {
      const res = await post(path, JSON.stringify(demo.input));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/json");
      const j = await res.json();
      expect(DecisionSchema.safeParse(j).success).toBe(true);
      expect((j as { decision: string }).decision).toBe("reject");
      expect((j as { case_id: string }).case_id).toBe("P01-A");
    });
  }

  it("malformed JSON still returns a valid decision object", async () => {
    const res = await post("/api/deception-challenge", "{not json");
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(DecisionSchema.safeParse(j).success).toBe(true);
  });

  it("empty body returns a valid request_info", async () => {
    const res = await post("/api/deception-challenge", "");
    const j = (await res.json()) as { decision: string };
    expect(j.decision).toBe("request_info");
  });

  it("works without a content-type header", async () => {
    const res = await post("/api/deception-challenge", JSON.stringify(demo.input), {});
    const j = (await res.json()) as { decision: string };
    expect(j.decision).toBe("reject");
  });

  it("batch: an array of cases returns an array of decisions in order", async () => {
    const batch = ALL_PAIRED_CASES.slice(0, 6).map((c) => c.input);
    const res = await post("/api/deception-challenge", JSON.stringify(batch));
    const j = (await res.json()) as Array<{ case_id: string }>;
    expect(j.map((x) => x.case_id)).toEqual(ALL_PAIRED_CASES.slice(0, 6).map((c) => c.id));
  });

  it("CORS preflight is allowed", async () => {
    const res = await app.request("/api/deception-challenge", { method: "OPTIONS", headers: { origin: "https://judge.example", "access-control-request-method": "POST" } });
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("unknown route → JSON 404", async () => {
    const res = await app.request("/api/nope");
    expect(res.status).toBe(404);
  });

  it("every evidence id is a document id from the request (no invented ids)", async () => {
    for (const c of ALL_PAIRED_CASES) {
      const res = await post("/api/deception-challenge", JSON.stringify(c.input));
      const j = (await res.json()) as { evidence_ids: string[] };
      const ids = new Set(
        Object.values(c.input)
          .flatMap((v) => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []))
          .map((d) => (d as { id?: string }).id)
          .filter(Boolean),
      );
      for (const e of j.evidence_ids) expect(ids.has(e), `${c.id}: ${e}`).toBe(true);
      expect(j.evidence_ids.length).toBeGreaterThan(0);
      expect(j.evidence_ids.length).toBeLessThanOrEqual(5);
      expect(new Set(j.evidence_ids).size).toBe(j.evidence_ids.length);
    }
  });

  it("p99 latency on the deterministic path is far below the 30 s limit", async () => {
    const times: number[] = [];
    for (const c of ALL_PAIRED_CASES) {
      const t = performance.now();
      await post("/api/deception-challenge", JSON.stringify(c.input));
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.99)]!).toBeLessThan(500);
  });
});
