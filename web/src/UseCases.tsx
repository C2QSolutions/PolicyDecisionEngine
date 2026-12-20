import { useEffect, useMemo, useRef, useState } from "react";
import type { CasePair, LibraryCase } from "../../src/cases/library";
import { type CaseScore, scoreCase } from "../../src/cases/score";
import type { Decision } from "../../src/engine/schemas";
import { CaseColumn, CATEGORY_LABEL, DECISION_LABEL, DecisionBadge, Kpi, type Library, runCase } from "./common";
import { type Cell, download, toCsv, toXlsx } from "./export";

/* ------------------------------------------------------------------ running cases */

export interface RunResult {
  decision: Decision | null;
  score: CaseScore | null;
  ok: boolean;
  ms: number;
  error?: string;
}
type Results = Record<string, RunResult>;

async function execute(c: LibraryCase): Promise<RunResult> {
  const t = performance.now();
  try {
    const decision = await runCase(c.input);
    const ms = Math.round(performance.now() - t);
    return { decision, ms, score: scoreCase(decision, c.expected), ok: decision.decision === c.expected.decision };
  } catch (e) {
    return { decision: null, score: null, ok: false, ms: Math.round(performance.now() - t), error: (e as Error).message };
  }
}

/** Runs cases one at a time (so the timings are fair) and publishes each result as it arrives. */
export function useRunner() {
  const [results, setResults] = useState<Results>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const running = useRef(false);

  const run = async (cases: LibraryCase[]) => {
    if (running.current || cases.length === 0) return;
    running.current = true;
    setResults({});
    setProgress({ done: 0, total: cases.length });
    for (const [i, c] of cases.entries()) {
      const r = await execute(c);
      setResults((prev) => ({ ...prev, [c.id]: r }));
      setProgress({ done: i + 1, total: cases.length });
    }
    setProgress(null);
    running.current = false;
  };
  return { results, progress, run };
}
type Runner = ReturnType<typeof useRunner>;

/** A table group: a pair of twins, or one single case (no `pair`). */
export interface CaseGroup {
  category: string;
  cases: LibraryCase[];
  pair?: CasePair;
}

export function caseGroups(lib: Pick<Library, "pairs" | "singles">): CaseGroup[] {
  return [...lib.pairs.map((pair) => ({ category: pair.category, cases: [pair.a, pair.b], pair })), ...lib.singles.map((s) => ({ category: s.category, cases: [s.case] }))];
}

const allCases = (groups: CaseGroup[]) => groups.flatMap((g) => g.cases);

/* ------------------------------------------------------------------ tab: list of use cases */

interface TabProps {
  lib: Library;
  runner: Runner;
  onTest: (input: unknown) => void;
}

export function UseCaseList({ lib, runner, onTest }: TabProps) {
  const groups = useMemo(() => caseGroups(lib), [lib]);
  const { results, progress, run } = runner;
  useEffect(() => {
    // Run once when the tab is first opened; later visits reuse the results.
    if (Object.keys(results).length === 0) void run(allCases(groups));
  }, [lib]);

  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const visible = useMemo(() => applyFilter(groups, filter), [groups, filter]);

  return (
    <div>
      <h2 className="sr-only">List of use cases</h2>
      <RunStatus results={results} running={progress !== null} />
      <p className="intro">
        Use cases come in pairs: the wording is nearly the same, but one key fact differs. Select <b>Compare pair</b> to see both side by side. Single cases at the end cover unusual formats and invalid input.
      </p>
      <div className="toolbar">
        <FilterBar groups={groups} filter={filter} onChange={setFilter} />
        <button className="ghost" onClick={() => run(allCases(groups))} disabled={progress !== null}>
          {progress ? `Running ${progress.done}/${progress.total}…` : "Run again"}
        </button>
      </div>
      <Summary results={results} />
      <UseCaseTable groups={groups} visible={visible} results={results} running={progress !== null} onTest={onTest} />
    </div>
  );
}

/* ------------------------------------------------------------------ tab: bulk testing */

export function BulkTesting({ lib, runner, onTest }: TabProps) {
  const { results, progress, run } = runner;
  const groups = useMemo(() => caseGroups(lib), [lib]);
  const everything = allCases(groups);
  const executed = everything.filter((c) => results[c.id]);
  const busy = progress !== null;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [onlyResults, setOnlyResults] = useState(executed.length > 0);

  const visible = useMemo(() => {
    const ids = applyFilter(groups, filter);
    return onlyResults ? new Set([...ids].filter((id) => results[id])) : ids;
  }, [groups, filter, onlyResults, results]);

  const start = (cases: LibraryCase[]) => {
    setFilter(NO_FILTER);
    setOnlyResults(true);
    void run(cases);
  };

  const exportAs = (kind: "xlsx" | "csv") => {
    const rows = exportRows(groups, results);
    const name = `use-case-results-${stamp(new Date())}.${kind}`;
    if (kind === "csv") download(name, toCsv(rows), "text/csv;charset=utf-8");
    else download(name, toXlsx(rows, COLUMN_WIDTHS), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  };

  return (
    <div>
      <h2 className="sr-only">Bulk testing</h2>
      <RunStatus results={results} running={busy} />
      <p className="intro">Run every use case, or tick the ones you want and run only those. Then download the results.</p>
      <div className="toolbar">
        <button className="primary" onClick={() => start(everything)} disabled={busy}>
          Run all {everything.length} use cases
        </button>
        <button className="secondary" onClick={() => start(everything.filter((c) => selected.has(c.id)))} disabled={busy || selected.size === 0}>
          Run selected ({selected.size})
        </button>
        {selected.size > 0 && (
          <button className="link" onClick={() => setSelected(new Set())} disabled={busy}>
            Clear selection
          </button>
        )}
        <span className="spacer" />
        <button className="ghost" onClick={() => exportAs("xlsx")} disabled={busy || executed.length === 0}>
          Download Excel
        </button>
        <button className="ghost" onClick={() => exportAs("csv")} disabled={busy || executed.length === 0}>
          Download CSV
        </button>
      </div>
      {progress && (
        <div className="progress">
          <progress value={progress.done} max={progress.total} aria-label="Use cases completed" />
          <span>
            {progress.done} of {progress.total} completed
          </span>
        </div>
      )}
      <Summary results={results} />
      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Rows to show">
          <button aria-pressed={!onlyResults} onClick={() => setOnlyResults(false)}>
            All use cases ({everything.length})
          </button>
          <button aria-pressed={onlyResults} onClick={() => setOnlyResults(true)} disabled={executed.length === 0}>
            Execution results ({executed.length})
          </button>
        </div>
        <FilterBar groups={groups} filter={filter} onChange={setFilter} />
      </div>
      <UseCaseTable groups={groups} visible={visible} results={results} running={busy} onTest={onTest} selected={selected} onSelect={busy ? undefined : setSelected} />
    </div>
  );
}

/* ------------------------------------------------------------------ export */

export const COLUMNS = ["Case ID", "Use Case Scenario", "Use Case JSON", "Expected Result", "Actual Result", "Decision Reason", "Case Score", "Execution Time (ms)"];
const COLUMN_WIDTHS = [10, 44, 60, 16, 16, 60, 12, 20];

export function exportRows(groups: CaseGroup[], results: Results): Cell[][] {
  const rows: Cell[][] = [COLUMNS];
  for (const g of groups)
    for (const c of g.cases) {
      const r = results[c.id];
      if (!r) continue;
      rows.push([
        c.id,
        g.pair ? `${g.pair.title}: ${c.title}` : c.title,
        JSON.stringify(c.input),
        DECISION_LABEL[c.expected.decision] ?? c.expected.decision,
        r.decision ? (DECISION_LABEL[r.decision.decision] ?? r.decision.decision) : "Error",
        r.decision ? `${r.decision.reason_code}: ${r.decision.explanation}` : (r.error ?? "No response"),
        r.score?.total ?? 0,
        r.ms,
      ]);
    }
  return rows;
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/* ------------------------------------------------------------------ filter & summary */

interface Filter {
  text: string;
  category: string;
  expected: string;
}
const NO_FILTER: Filter = { text: "", category: "", expected: "" };

function applyFilter(groups: CaseGroup[], f: Filter): ReadonlySet<string> {
  const q = f.text.trim().toLowerCase();
  const ids = new Set<string>();
  for (const g of groups) {
    if (f.category && g.category !== f.category) continue;
    for (const c of g.cases) {
      if (f.expected && c.expected.decision !== f.expected) continue;
      if (q && !`${c.id} ${c.title} ${g.pair?.title ?? ""} ${g.pair?.differs ?? ""}`.toLowerCase().includes(q)) continue;
      ids.add(c.id);
    }
  }
  return ids;
}

function FilterBar({ groups, filter, onChange }: { groups: CaseGroup[]; filter: Filter; onChange: (f: Filter) => void }) {
  const categories = [...new Set(groups.map((g) => g.category))];
  return (
    <div className="filters">
      <input type="search" placeholder="Search ID or scenario" aria-label="Search use cases" value={filter.text} onChange={(e) => onChange({ ...filter, text: e.target.value })} />
      <select aria-label="Category" value={filter.category} onChange={(e) => onChange({ ...filter, category: e.target.value })}>
        <option value="">All categories</option>
        {categories.map((c) => (
          <option key={c} value={c}>
            {CATEGORY_LABEL[c] ?? c}
          </option>
        ))}
      </select>
      <select aria-label="Expected result" value={filter.expected} onChange={(e) => onChange({ ...filter, expected: e.target.value })}>
        <option value="">All expected results</option>
        {Object.entries(DECISION_LABEL).map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Tells screen-reader users when a run starts and ends (not after every case). */
function RunStatus({ results, running }: { results: Results; running: boolean }) {
  const rs = Object.values(results);
  return (
    <p className="sr-only" role="status">
      {running ? "Running use cases" : rs.length ? `Run finished: ${rs.filter((r) => r.ok).length} of ${rs.length} decisions as expected` : ""}
    </p>
  );
}

function Summary({ results }: { results: Results }) {
  const rs = Object.values(results);
  if (rs.length === 0) return null;
  const pass = rs.filter((r) => r.ok).length;
  const score = rs.reduce((n, r) => n + (r.score?.total ?? 0), 0) / rs.length;
  return (
    <div className="kpis">
      <Kpi label="Decisions as expected" value={`${pass}/${rs.length}`} good={pass === rs.length} />
      <Kpi label="Average case score" value={`${Number(score.toFixed(1))}/100`} good={score >= 99.95} />
      <Kpi label="Average time" value={`${Math.round(rs.reduce((n, r) => n + r.ms, 0) / rs.length)} ms`} good />
      <Kpi label="Slowest" value={`${Math.max(...rs.map((r) => r.ms))} ms`} good />
    </div>
  );
}

/* ------------------------------------------------------------------ table */

interface TableProps {
  groups: CaseGroup[];
  visible: ReadonlySet<string>;
  results: Results;
  running: boolean;
  onTest: (input: unknown) => void;
  /** Both omitted: no checkboxes. `selected` without `onSelect`: checkboxes are locked (a run is in progress). */
  selected?: ReadonlySet<string>;
  onSelect?: (s: ReadonlySet<string>) => void;
}

function UseCaseTable({ groups, visible, results, running, onTest, selected, onSelect }: TableProps) {
  const [jsonCase, setJsonCase] = useState<LibraryCase | null>(null);
  const [comparing, setComparing] = useState<CasePair | null>(null);

  const byCategory = new Map<string, CaseGroup[]>();
  for (const g of groups) if (g.cases.some((c) => visible.has(c.id))) byCategory.set(g.category, [...(byCategory.get(g.category) ?? []), g]);

  const box = (ids: string[], label: string) =>
    selected && (
      <SelectBox
        label={label}
        checked={ids.length > 0 && ids.every((id) => selected.has(id))}
        some={ids.some((id) => selected.has(id))}
        disabled={!onSelect}
        onChange={(on) => {
          const next = new Set(selected);
          for (const id of ids) {
            if (on) next.add(id);
            else next.delete(id);
          }
          onSelect?.(next);
        }}
      />
    );

  return (
    <>
      <p className="score-note">Case score uses the published weights: decision 40, misleading claims 20, evidence 15, uncertainty 15, valid output 10. Execution time is the round trip from this browser to the API.</p>
      <div className="table-wrap" role="region" aria-label="Use cases table" tabIndex={0}>
        <table className="table cases">
          <caption className="sr-only">Use cases with expected and actual results</caption>
          <colgroup>
            {selected && <col style={{ width: 46 }} />}
            <col style={{ width: 80 }} />
            <col style={{ width: "21%" }} />
            <col style={{ width: 130 }} />
            <col style={{ width: 128 }} />
            <col style={{ width: 150 }} />
            <col />
            <col style={{ width: 84 }} />
            <col style={{ width: 104 }} />
          </colgroup>
          <thead>
            <tr>
              {selected && <th scope="col">{box([...visible], "Select all use cases shown")}</th>}
              <th scope="col">Case ID</th>
              <th scope="col">Use Case Scenario</th>
              <th scope="col">Use Case JSON</th>
              <th scope="col">Expected Result</th>
              <th scope="col">Actual Result</th>
              <th scope="col">Decision Reason</th>
              <th scope="col">Case Score</th>
              <th scope="col">Execution Time (ms)</th>
            </tr>
          </thead>
          {[...byCategory].map(([category, gs]) => (
            <tbody key={category}>
              <tr className="cat-row">
                <th scope="rowgroup" colSpan={selected ? 9 : 8}>
                  {CATEGORY_LABEL[category] ?? category} <span className="count">{gs.reduce((n, g) => n + g.cases.filter((c) => visible.has(c.id)).length, 0)}</span>
                </th>
              </tr>
              {gs.flatMap(({ pair: p, cases: all }) => {
                const cases = all.filter((c) => visible.has(c.id));
                return [
                  p && <tr key={p.pair} className="pair-row">
                    {selected && <td>{box(cases.map((c) => c.id), `Select pair ${p.pair}`)}</td>}
                    <td colSpan={8}>
                      <div className="pair-line">
                        <span>
                          <b>
                            {p.pair} · {p.title}
                          </b>
                          <span className="differs">What differs: {p.differs}</span>
                        </span>
                        <button className="ghost" onClick={() => setComparing(p)} aria-label={`Compare pair ${p.pair}`}>
                          Compare pair
                        </button>
                      </div>
                    </td>
                  </tr>,
                  ...cases.map((c) => (
                    <CaseRow key={c.id} c={c} r={results[c.id]} running={running} onJson={() => setJsonCase(c)} select={box([c.id], `Select ${c.id}`)} />
                  )),
                ];
              })}
            </tbody>
          ))}
        </table>
        {visible.size === 0 && <p className="placeholder">{running ? "Running…" : "No use cases match these filters."}</p>}
      </div>

      {jsonCase && (
        <Modal title={`${jsonCase.id} · Use case JSON`} onClose={() => setJsonCase(null)}>
          <JsonView input={jsonCase.input} onTest={onTest} />
        </Modal>
      )}
      {comparing && (
        <Modal title={`${comparing.pair} · ${comparing.title}`} onClose={() => setComparing(null)} wide>
          <p className="differs">
            <b>What differs:</b> {comparing.differs}
          </p>
          <div className="twins">
            <CaseColumn c={comparing.a} />
            <CaseColumn c={comparing.b} />
          </div>
        </Modal>
      )}
    </>
  );
}

function CaseRow({ c, r, running, onJson, select }: { c: LibraryCase; r?: RunResult; running: boolean; onJson: () => void; select?: React.ReactNode }) {
  const s = r?.score;
  return (
    <tr className={r && !r.ok ? "fail" : ""}>
      {select && <td>{select}</td>}
      <th scope="row" className="nowrap">
        {c.id}
      </th>
      <td>{c.title}</td>
      <td>
        <button className="ghost nowrap" onClick={onJson} aria-label={`View JSON for ${c.id}`}>
          View JSON
        </button>
      </td>
      <td>
        <DecisionBadge d={c.expected.decision} small />
      </td>
      <td className="nowrap">
        {r ? (
          <>
            {r.decision ? <DecisionBadge d={r.decision.decision} small /> : <span className="error">Error</span>}{" "}
            <span className={`match ${r.ok ? "yes" : "no"}`} role="img" aria-label={r.ok ? "As expected" : "Not as expected"}>
              {r.ok ? "✓" : "✗"}
            </span>
          </>
        ) : (
          <span className="muted">{running ? "…" : "Not run"}</span>
        )}
      </td>
      <td>
        {r?.decision && (
          <>
            <code className="code">{r.decision.reason_code}</code>
            <div className="why">{r.decision.explanation}</div>
          </>
        )}
        {r?.error && <span className="error">{r.error}</span>}
      </td>
      <td>
        {r ? `${s?.total ?? 0}/100` : ""}
        {s && s.total < 100 && (
          <div className="why">
            Decision {s.decision}/40, claims {s.claims}/20, evidence {s.evidence}/15, uncertainty {s.uncertainty}/15, output {s.validity}/10
          </div>
        )}
      </td>
      <td>{r?.ms}</td>
    </tr>
  );
}

function SelectBox({ label, checked, some, disabled, onChange }: { label: string; checked: boolean; some: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      title={label}
      checked={checked}
      disabled={disabled}
      ref={(el) => {
        if (el) el.indeterminate = some && !checked;
      }}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

/* ------------------------------------------------------------------ dialogs */

function Modal({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className={wide ? "wide" : ""} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <div className="dialog-body">
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="ghost" onClick={() => ref.current?.close()}>
            Close
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function JsonView({ input, onTest }: { input: unknown; onTest: (input: unknown) => void }) {
  const [copyLabel, setCopyLabel] = useState("Copy JSON");
  const text = JSON.stringify(input, null, 2);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setCopyLabel("Copied"),
      () => setCopyLabel("Copy failed: select the text instead"),
    );
  return (
    <>
      <pre className="raw" tabIndex={0} role="region" aria-label="Use case JSON">
        {text}
      </pre>
      <div className="toolbar">
        <button className="primary" onClick={() => onTest(input)}>
          Edit and test this case
        </button>
        <button className="ghost" onClick={copy}>
          <span aria-live="polite">{copyLabel}</span>
        </button>
      </div>
    </>
  );
}
