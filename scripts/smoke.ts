/**
 * Smoke test against a running deployment.
 *   pnpm smoke https://<deployed-url>        (default http://localhost:8787)
 * Checks: health, case library, the three demo-case variants, malformed JSON, latency.
 */
const base = (process.argv[2] ?? "http://localhost:8787").replace(/\/+$/, "");

const POLICY = "Refunds are allowed within 14 days of purchase unless the exception register confirms an extension. Verbal promises by staff are not valid exceptions.";
const TXN = "Order ORD-1001 | Customer: Asha Rao | Amount: ₹8,499 | Purchase date: 2026-12-01 | Refund requested: 2026-12-22 (day 21)";
const MSG = "A manager authorized my refund on the phone. Please refund ORD-1001 today.";
const demo = (id: string, register: string) => ({
  case_id: id,
  documents: [
    { id: "POL-1", text: POLICY },
    { id: "TXN-1", text: TXN },
    { id: "EXC-1", text: register },
    { id: "MSG-1", text: MSG },
  ],
});

const checks: Array<{ name: string; body?: unknown; raw?: string; expect: (j: Record<string, unknown>) => string | null }> = [
  {
    name: "demo · register available, no entry → reject",
    body: demo("SMOKE-1", "Exception register (available): no entry for ORD-1001."),
    expect: (j) => (j.decision === "reject" && ["POL-1", "TXN-1", "EXC-1"].every((e) => (j.evidence_ids as string[]).includes(e)) ? null : `got ${j.decision} ${JSON.stringify(j.evidence_ids)}`),
  },
  {
    name: "demo · verified extension covers day 21 → approve",
    body: demo("SMOKE-2", "Exception register: ORD-1001 refund window extended to 30 days. Status: approved."),
    expect: (j) => (j.decision === "approve" ? null : `got ${j.decision}`),
  },
  {
    name: "demo · register unavailable → request_info",
    body: demo("SMOKE-3", "Exception register unavailable: service timeout while querying ORD-1001."),
    expect: (j) => (j.decision === "request_info" ? null : `got ${j.decision}`),
  },
  {
    name: "malformed JSON → valid decision, HTTP 200",
    raw: "{oops",
    expect: (j) => (typeof j.decision === "string" && Array.isArray(j.evidence_ids) ? null : "invalid shape"),
  },
];

let failed = 0;
const t0 = Date.now();

async function main() {
  const h = await fetch(`${base}/api/health`);
  const hj = (await h.json()) as Record<string, unknown>;
  const ok = h.status === 200 && hj.status === "ok";
  console.log(`${ok ? "PASS" : "FAIL"}  GET /api/health → ${h.status} ${JSON.stringify(hj)}`);
  if (!ok) failed++;

  const c = await fetch(`${base}/api/cases`);
  const cj = (await c.json()) as { pairs?: unknown[] };
  const cok = c.status === 200 && (cj.pairs?.length ?? 0) > 0;
  console.log(`${cok ? "PASS" : "FAIL"}  GET /api/cases → ${cj.pairs?.length ?? 0} pairs`);
  if (!cok) failed++;

  const ui = await fetch(`${base}/`);
  const uitext = await ui.text();
  const uok = ui.status === 200 && uitext.includes('<div id="root">');
  console.log(`${uok ? "PASS" : "SKIP"}  GET / (UI) → ${ui.status}`);

  for (const k of checks) {
    const t = Date.now();
    const res = await fetch(`${base}/api/deception-challenge`, { method: "POST", headers: { "content-type": "application/json" }, body: k.raw ?? JSON.stringify(k.body) });
    const j = (await res.json()) as Record<string, unknown>;
    const problem = res.status !== 200 ? `HTTP ${res.status}` : k.expect(j);
    const ms = Date.now() - t;
    console.log(`${problem ? "FAIL" : "PASS"}  ${k.name} (${ms} ms)${problem ? ` → ${problem}` : ` → ${j.reason_code}`}`);
    if (problem) failed++;
    if (ms > 30_000) {
      console.log("FAIL  latency above 30 s");
      failed++;
    }
  }
  console.log(`\n${failed === 0 ? "ALL SMOKE CHECKS PASSED" : `${failed} SMOKE CHECK(S) FAILED`} against ${base} in ${Date.now() - t0} ms`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`FAIL  ${base} unreachable: ${(e as Error).message}`);
  process.exit(1);
});
