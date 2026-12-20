import { useRef, useState } from "react";
import { buildCurl, parseCurl, type Terminal, TERMINALS, toTerminal } from "./curl";

interface Reply {
  status: number;
  ok: boolean;
  ms: number;
  text: string;
}

/** An editable curl command with copy and execute; the response appears underneath. */
export function ApiConsole({ sample, second }: { sample: object; second: object }) {
  const origin = window.location.origin;
  const endpoint = `${origin}/api/deception-challenge`;
  const samples: Record<string, string> = {
    "Decide one case": buildCurl(endpoint, sample),
    "Decide a batch of cases": buildCurl(endpoint, [sample, second]),
    "Check API health": buildCurl(`${origin}/api/health`),
    "List all use cases": buildCurl(`${origin}/api/cases`),
  };
  const [chosen, setChosen] = useState("Decide one case");
  const [command, setCommand] = useState(samples[chosen]!);
  const [reply, setReply] = useState<Reply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [terminal, setTerminal] = useState<Terminal>(() => (/windows/i.test(navigator.userAgent) ? "powershell" : "posix"));

  /** The command as one line for the chosen terminal; null (with a message) if it cannot be read. */
  const forTerminal = () => {
    try {
      setError(null);
      return toTerminal(parseCurl(command, origin), terminal);
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  };

  const load = (name: string) => {
    setChosen(name);
    setCommand(samples[name]!);
    setReply(null);
    setError(null);
  };

  const execute = async () => {
    if (busy) return;
    setError(null);
    setReply(null);
    setBusy(true);
    try {
      const { url, method, headers, body } = parseCurl(command, origin);
      const t = performance.now();
      const res = await fetch(url, { method, headers, body });
      const raw = await res.text();
      const ms = Math.round(performance.now() - t);
      let text = raw;
      try {
        text = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        // not JSON: show it as received
      }
      setReply({ status: res.status, ok: res.ok, ms, text });
    } catch (e) {
      setError(e instanceof TypeError ? "The API could not be reached. Check that the server is running." : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="console">
      <div className="toolbar">
        <label>
          Sample request{" "}
          <select value={chosen} onChange={(e) => load(e.target.value)}>
            {Object.keys(samples).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <button className="ghost" onClick={() => load(chosen)}>
          Reset
        </button>
        <label className="right">
          Copy for{" "}
          <select value={terminal} onChange={(e) => setTerminal(e.target.value as Terminal)}>
            {Object.entries(TERMINALS).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="codebox">
        <textarea
          aria-label="curl command"
          spellCheck={false}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onCopy={(e) => {
            // Ctrl + A, Ctrl + C gives the same one-line command as the button
            const { selectionStart, selectionEnd } = e.currentTarget;
            if (selectionStart !== 0 || selectionEnd !== command.length) return;
            const line = forTerminal();
            if (!line) return;
            e.clipboardData.setData("text/plain", line);
            e.preventDefault();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void execute();
          }}
        />
        <div className="field-actions">
          <CopyButton text={forTerminal} what="command" />
          <button className="execute" onClick={execute} disabled={busy} title="Execute (Ctrl + Enter)">
            {busy ? "Executing…" : "▶ Execute"}
          </button>
        </div>
      </div>
      <p className="hint">Edit the command and select Execute to run it in this page (this application's API only). Copy gives the same request as a single line, ready to paste into {TERMINALS[terminal]}.</p>

      <div aria-live="polite">
        {error && <p className="error" role="alert">{error}</p>}
        {reply && (
          <>
            <h3>
              Response <span className={`pill ${reply.ok ? "ok" : "bad"}`}>HTTP {reply.status}</span> <span className="muted">{reply.ms} ms</span>
            </h3>
            <div className="codebox">
              <pre className="raw" tabIndex={0} role="region" aria-label="API response">
                {reply.text}
              </pre>
              <div className="field-actions">
                <CopyButton text={() => reply.text} what="response" />
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function CopyButton({ text, what }: { text: () => string | null; what: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const copy = async () => {
    const value = text();
    if (value === null) return;
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 4000);
  };
  return (
    <button className={`copy ${state}`} onClick={copy} aria-label={state === "idle" ? `Copy ${what}` : undefined} title={`Copy ${what}`}>
      <span aria-live="polite">
        {state === "copied" ? (
          "✓ Successfully copied"
        ) : state === "failed" ? (
          "Copy failed: press Ctrl + C"
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
            <rect x="9" y="9" width="12" height="12" rx="2" />
            <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
          </svg>
        )}
      </span>
    </button>
  );
}
