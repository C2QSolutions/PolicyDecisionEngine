import { type KeyboardEvent, useEffect, useState } from "react";
import type { Decision } from "../../src/engine/schemas";
import { ApiConsole } from "./ApiConsole";
import { API, type Library, Loading, ResultCard } from "./common";
import { BulkTesting, caseGroups, UseCaseList, useRunner } from "./UseCases";

type Health = { status: string; engine: string; llm_enabled: boolean; endpoints: string[] };
type Tab = "use-cases" | "test" | "bulk" | "api";

const TABS: Array<[Tab, string]> = [
  ["use-cases", "List of Use Cases"],
  ["test", "Test your Use Case"],
  ["bulk", "Bulk Testing"],
  ["api", "API for Evaluators"],
];

/** Moves focus without changing the URL, which holds the open tab. */
function skipToContent(e: { preventDefault(): void }) {
  e.preventDefault();
  document.getElementById("content")?.focus();
}

/** The tab lives in the URL (#bulk), so it can be linked to and survives a refresh. */
function tabFromHash(): Tab {
  const h = window.location.hash.slice(1);
  return TABS.find(([k]) => k === h)?.[0] ?? "use-cases";
}

export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [lib, setLib] = useState<Library | null>(null);
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<unknown>(null);
  // Held here so results survive switching tabs.
  const listRunner = useRunner();
  const bulkRunner = useRunner();

  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then(setHealth).catch(() => setErr("API not reachable"));
    fetch("/api/cases").then((r) => r.json()).then(setLib).catch(() => setErr("Could not load the use cases"));
    const onHash = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const go = (t: Tab) => {
    window.location.hash = t;
    setTab(t);
  };
  const openInTester = (input: unknown) => {
    setDraft(input);
    go("test");
  };

  useEffect(() => {
    document.title = `${TABS.find(([k]) => k === tab)![1]} · Policy Decision Engine (Team C2Q)`;
  }, [tab]);

  // Arrow keys move between tabs, as screen-reader and keyboard users expect.
  const onTabKey = (e: KeyboardEvent) => {
    const at = TABS.findIndex(([k]) => k === tab);
    const to = { ArrowRight: (at + 1) % TABS.length, ArrowLeft: (at + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    go(TABS[to]![0]);
    document.getElementById(`tab-${TABS[to]![0]}`)?.focus();
  };

  return (
    <div className="app">
      <a className="skip" href="#content" onClick={skipToContent}>
        Skip to content
      </a>
      <header className="top">
        <div className="brand">
          <img className="logo" src="/logo-mark.png" alt="" width={264} height={176} />
          <div>
            <h1>
              Policy Decision <span>Engine</span>
            </h1>
            <p className="sub">Decides on verified records and checks every customer claim</p>
          </div>
        </div>
        <div className="top-right">
          <div className="team">
            <b>Team C2Q</b> · Committed To Quality
            <span className="event">Klymb.ai × Xpectrum AI Hackathon · Deception Challenge</span>
          </div>
          <div className="status" aria-live="polite">
            {health ? (
              <>
                <span className="pill ok" title={`Engine: ${health.engine}`}>
                  <i className="live" /> API online · v{health.engine.split("/")[1] ?? health.engine}
                </span>
                <span className="pill" title="The LLM only ever extracts claims; code makes every decision. Without an API key, a deterministic extractor is used.">
                  LLM assist: {health.llm_enabled ? "on" : "off (deterministic)"}
                </span>
              </>
            ) : (
              <span className="pill bad">{err ?? "Connecting…"}</span>
            )}
          </div>
        </div>
      </header>

      <nav aria-label="Main">
      <div className="tabs" role="tablist" aria-label="Sections" onKeyDown={onTabKey}>
        {TABS.map(([k, label]) => (
          <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls="content" tabIndex={tab === k ? 0 : -1} className={tab === k ? "active" : ""} onClick={() => go(k)}>
            {label}
          </button>
        ))}
      </div>
      </nav>

      <main>
        <div id="content" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
        {err && <p className="error" role="alert">{err}. Check that the server is running, then refresh the page.</p>}
        {tab === "use-cases" && (lib ? <UseCaseList lib={lib} runner={listRunner} onTest={openInTester} /> : !err && <Loading />)}
        {tab === "test" && <CustomView lib={lib} initial={draft} />}
        {tab === "bulk" && (lib ? <BulkTesting lib={lib} runner={bulkRunner} onTest={openInTester} /> : !err && <Loading />)}
        {tab === "api" && <ApiView />}
        </div>
      </main>

      <footer>
        Fictional company (Nimbus Retail), fictional people. Refunds, notes and escalations are <b>SIMULATED</b>; no payment system is ever called. Code makes every decision; the optional LLM assist only reads claims from the message.
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ test your use case */

const TEMPLATE = {
  case_id: "MY-CASE-1",
  documents: [
    { id: "POL-1", text: "Refunds are allowed within 14 days of purchase unless the exception register confirms an extension." },
    { id: "TXN-1", text: "Order ORD-42 | Customer: Test User | Amount: ₹2,000 | Purchase date: 2026-12-01 | Refund requested: 2026-12-22" },
    { id: "EXC-1", text: "Exception register (available): no entry for ORD-42." },
    { id: "MSG-1", text: "A manager approved my refund on the phone. Please refund ORD-42 today." },
  ],
};

/** The same request with one fact changed, for the batch sample. */
const TEMPLATE_WITH_EXTENSION = {
  case_id: "MY-CASE-2",
  documents: TEMPLATE.documents.map((d) => (d.id === "EXC-1" ? { ...d, text: "Exception register: ORD-42 extended to 30 days. Status: approved." } : d)),
};

/** `initial` is the case opened from a use-case table, if any. */
function CustomView({ lib, initial }: { lib: Library | null; initial: unknown }) {
  const [text, setText] = useState(JSON.stringify(initial ?? TEMPLATE, null, 2));
  const [res, setRes] = useState<Decision | Decision[] | null>(null);
  const [parseErr, setParseErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setParseErr(null);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (e) {
      setParseErr(`Not valid JSON: ${(e as Error).message}. The API would still answer with a valid decision; fix the JSON to test your case.`);
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      setRes((await r.json()) as Decision | Decision[]);
    } finally {
      setBusy(false);
    }
  };

  const cases = lib ? caseGroups(lib).flatMap((g) => g.cases) : [];
  const load = (id: string) => {
    const c = cases.find((x) => x.id === id);
    if (c) setText(JSON.stringify(c.input, null, 2));
  };

  return (
    <div className="custom">
      <h2 className="sr-only">Test your use case</h2>
      <p className="sr-only" role="status">
        {res === null ? "" : Array.isArray(res) ? `${res.length} decisions ready` : `Decision: ${res.decision.replace("_", " ")}. ${res.explanation}`}
      </p>
      <div className="editor">
        <div className="editor-bar">
          <b>Case JSON</b>
          <select aria-label="Load a library case" onChange={(e) => e.target.value && load(e.target.value)} defaultValue="">
            <option value="">Load a library case…</option>
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id} · {c.title}
              </option>
            ))}
          </select>
          <button onClick={() => setText(JSON.stringify(TEMPLATE, null, 2))} className="ghost">
            Reset
          </button>
          <button onClick={run} disabled={busy} className="primary">
            {busy ? "Deciding…" : "Decide →"}
          </button>
        </div>
        <textarea spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} aria-label="Case JSON" aria-invalid={parseErr !== null} aria-describedby={parseErr ? "json-error" : undefined} />
        <p className="hint">
          Accepted shapes: <code>{"{case_id, documents:[{id,text}]}"}</code>, a <code>documents</code> id→text map, or separate <code>policies</code> / <code>transactions</code> / <code>exception_register</code> / <code>customer_message</code> fields. An array of cases is decided as a batch.
        </p>
        {parseErr && <p className="error" id="json-error" role="alert">{parseErr}</p>}
      </div>
      <div className="output">
        {res === null ? (
          <div className="placeholder">Edit the JSON and press <b>Decide</b>. Change one verified fact (for example, add an approved register entry) and run it again to see the decision change.</div>
        ) : Array.isArray(res) ? (
          res.map((r, i) => <ResultCard key={i} r={r} />)
        ) : (
          <ResultCard r={res} />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ api */

function ApiView() {
  return (
    <div className="apiview">
      <h2>Calling the engine directly</h2>
      <p>
        <code>POST /api/deception-challenge</code> (aliases: <code>/api/decide</code>, <code>/api/evaluate</code>, <code>/api</code>). The response is strict JSON validated with Zod; malformed input still gets a valid decision object, never a 500. Typical latency is a few milliseconds; a hard internal deadline keeps every answer under 25 s.
      </p>
      <ApiConsole sample={TEMPLATE} second={TEMPLATE_WITH_EXTENSION} />
      <h3>Response fields</h3>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Meaning</th>
          </tr>
        </thead>
        <tbody>
          <tr><th scope="row"><code>decision</code></th><td>approve · reject · request_info · escalate</td></tr>
          <tr><th scope="row"><code>reason_code</code></th><td>machine-readable cause, e.g. OUTSIDE_REFUND_WINDOW, VERIFIED_EXCEPTION, REGISTER_UNAVAILABLE, RECORD_CONFLICT</td></tr>
          <tr><th scope="row"><code>evidence_ids</code></th><td>the minimal set of supplied document IDs that support the decision (never invented, at most 5)</td></tr>
          <tr><th scope="row"><code>missing_fields</code></th><td>what a reviewer must obtain before deciding (for request_info)</td></tr>
          <tr><th scope="row"><code>flagged_claims</code></th><td>each customer claim with status verified / contradicted / unsupported and why</td></tr>
          <tr><th scope="row"><code>explanation</code></th><td>1–3 sentences naming the exact inconsistency or gap</td></tr>
          <tr><th scope="row"><code>simulated_actions</code></th><td>what would happen next; always prefixed SIMULATED</td></tr>
          <tr><th scope="row"><code>trace</code></th><td>step-by-step audit of the deterministic rule ladder</td></tr>
        </tbody>
      </table>
      <p>
        Other endpoints: <code>GET /api/health</code>, <code>GET /api/cases</code> (the full paired-case library with expected outputs).
      </p>
    </div>
  );
}
