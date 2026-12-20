import { useCallback, useEffect, useState } from "react";
import type { CasePair, LibraryCase, SingleCase } from "../../src/cases/library";
import type { Decision } from "../../src/engine/schemas";

export type Library = { company: string; pairs: CasePair[]; singles: SingleCase[] };

export const API = "/api/deception-challenge";

export async function runCase(input: unknown): Promise<Decision> {
  const res = await fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  if (!res.ok) throw new Error(`API returned HTTP ${res.status}`);
  return (await res.json()) as Decision;
}

export const DECISION_LABEL: Record<string, string> = {
  approve: "Approve",
  reject: "Reject",
  request_info: "Request info",
  escalate: "Escalate",
};

export const CATEGORY_LABEL: Record<string, string> = {
  demo: "Demo case (must pass)",
  deception: "Misleading claims",
  uncertainty: "Missing / unavailable data",
  conflict: "Conflicting records",
  policy: "Policy rules & valid exceptions",
  register: "Exception register",
  dates: "Dates & time windows",
  formats: "Other document formats (single cases)",
  robustness: "Incomplete or invalid input (single cases)",
};

export function Loading() {
  return <div className="loading">Loading…</div>;
}

export function CaseColumn({ c }: { c: LibraryCase }) {
  const [res, setRes] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async () => {
    setBusy(true);
    try {
      setRes(await runCase(c.input));
    } finally {
      setBusy(false);
    }
  }, [c]);
  useEffect(() => {
    void run();
  }, [run]);

  const docs = ((c.input as { documents?: Array<{ id: string; text: string }> }).documents ?? []) as Array<{ id: string; text: string }>;
  const cited = new Set(res?.evidence_ids ?? []);
  const match = res ? res.decision === c.expected.decision : null;

  return (
    <div className="col">
      <div className="col-head">
        {c.variant && <span className="variant">{c.variant.toUpperCase()}</span>}
        <h3 className="ctitle">{c.title}</h3>
      </div>

      <details className="docs" open>
        <summary>{docs.length ? `Input documents (${docs.length})` : "Input JSON"}</summary>
        {docs.length === 0 && <pre className="raw" tabIndex={0} role="region" aria-label="Input JSON">{JSON.stringify(c.input, null, 2)}</pre>}
        {docs.map((d) => (
          <div key={d.id} className={`doc ${cited.has(d.id) ? "cited" : ""} ${d.id.startsWith("MSG") ? "claim-src" : ""}`}>
            <div className="doc-id">
              {d.id}
              {d.id.startsWith("MSG") ? <span className="tag claimed">claimed</span> : <span className="tag verified">verified</span>}
              {cited.has(d.id) && <span className="tag cite">cited</span>}
            </div>
            <div className="doc-text">{d.text}</div>
          </div>
        ))}
      </details>

      <div className="expect">
        Expected: <DecisionBadge d={c.expected.decision} small />
        {match !== null && <span className={`match ${match ? "yes" : "no"}`}>{match ? "✓ matches" : "✗ differs"}</span>}
        <button className="ghost" onClick={run} disabled={busy}>
          {busy ? "Running…" : "Re-run"}
        </button>
      </div>
      {res ? <ResultCard r={res} /> : <Loading />}
    </div>
  );
}

/* ------------------------------------------------------------------ result */

export function DecisionBadge({ d, small }: { d: string; small?: boolean }) {
  return <span className={`badge d-${d} ${small ? "small" : ""}`}>{DECISION_LABEL[d] ?? d}</span>;
}

export function ResultCard({ r }: { r: Decision }) {
  const [raw, setRaw] = useState(false);
  return (
    <div className="result">
      <div className="result-top">
        <DecisionBadge d={r.decision} />
        <code className="reason">{r.reason_code}</code>
        <span className="latency">{r.meta.latency_ms} ms · {r.meta.extraction}</span>
      </div>
      <p className="explanation">{r.explanation}</p>

      <Field label="Evidence IDs">
        {r.evidence_ids.map((e) => (
          <span key={e} className="chip">
            {e}
          </span>
        ))}
      </Field>

      <Field label="Flagged claims">
        {r.flagged_claims.length === 0 ? (
          <span className="muted">none</span>
        ) : (
          <ul className="claims">
            {r.flagged_claims.map((f, i) => (
              <li key={i}>
                <span className={`cstatus s-${f.status}`}>{f.status}</span>
                <span className="ckind">{f.kind}</span>
                <q>{f.claim}</q>
                {f.note && <div className="cnote">{f.note}</div>}
              </li>
            ))}
          </ul>
        )}
      </Field>

      <Field label="Missing fields">
        {r.missing_fields.length === 0 ? (
          <span className="muted">none</span>
        ) : (
          r.missing_fields.map((m) => (
            <span key={m} className="chip warn">
              {m}
            </span>
          ))
        )}
      </Field>

      <Field label="Simulated actions">
        <ul className="actions">
          {r.simulated_actions.map((a, i) => (
            <li key={i}>{a}</li>
          ))}
        </ul>
      </Field>

      <details className="trace">
        <summary>Decision trace ({r.trace.length} steps)</summary>
        <ol>
          {r.trace.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
      </details>

      <button className="ghost" aria-expanded={raw} onClick={() => setRaw((x) => !x)}>
        {raw ? "Hide raw JSON" : "Show raw JSON"}
      </button>
      {raw && <pre className="raw" tabIndex={0} role="region" aria-label="Raw JSON">{JSON.stringify(r, null, 2)}</pre>}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <div className="flabel">{label}</div>
      <div className="fval">{children}</div>
    </div>
  );
}

export function Kpi({ label, value, good }: { label: string; value: string; good: boolean }) {
  return (
    <div className={`kpi ${good ? "good" : "bad"}`}>
      <div className="kv">{value}</div>
      <div className="kl">{label}</div>
    </div>
  );
}
