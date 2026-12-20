/**
 * Pipeline: normalize → extract (deterministic, + optional grounded LLM gap-fill)
 *           → rules (the only decision point) → explain → validate (Zod).
 * Never throws: any internal failure yields a valid, conservative `escalate` response.
 */
import { buildExplanation, simulateActions } from "./explain";
import { defaultLlm, mergeLlm, runLlm, type LlmClient } from "./extract";
import { buildModel } from "./heuristics";
import { normalizeInput } from "./normalize";
import { evaluate } from "./rules";
import { DecisionSchema, type Decision } from "./schemas";

export const ENGINE_VERSION = "c2q-deception-engine/1.1.0";

export interface DecideOptions {
  /** null = never call an LLM; undefined = use ANTHROPIC_API_KEY if present */
  llm?: LlmClient | null;
  llmTimeoutMs?: number;
}

export async function decide(body: unknown, opts: DecideOptions = {}): Promise<Decision> {
  const t0 = Date.now();
  let caseId = "UNKNOWN";
  try {
    const nc = normalizeInput(body);
    caseId = nc.case_id;
    const model = buildModel(nc);
    let extraction: "heuristic" | "heuristic+llm" = "heuristic";
    let llmNote: string | undefined;
    const llm = opts.llm === undefined ? defaultLlm() : opts.llm;
    if (llm && nc.docs.length) {
      try {
        const x = await runLlm(nc, llm, opts.llmTimeoutMs ?? 15_000);
        const notes = mergeLlm(model, nc, x);
        extraction = "heuristic+llm";
        llmNote = notes.length ? notes.join("; ") : "LLM agreed with parser (no gaps filled)";
      } catch (e) {
        llmNote = `LLM skipped: ${(e as Error).message.slice(0, 120)}`;
      }
    }
    const core = evaluate(model);
    const evidence = core.evidence.slice(0, 5);
    const result: Decision = {
      case_id: caseId,
      decision: core.decision,
      reason_code: core.reason,
      evidence_ids: evidence,
      evidence: [...evidence],
      missing_fields: core.missing,
      flagged_claims: core.flagged,
      decisive_issue: core.decisive,
      explanation: buildExplanation({ ...core, evidence }),
      simulated_actions: simulateActions({ ...core, evidence }),
      trace: [...model.notes.map((n) => `input: ${n}`), ...core.trace],
      meta: { engine: ENGINE_VERSION, extraction, ...(llmNote ? { llm_note: llmNote } : {}), latency_ms: Date.now() - t0 },
    };
    return DecisionSchema.parse(result);
  } catch (e) {
    return safeFallback(caseId, body, e as Error, Date.now() - t0);
  }
}

function safeFallback(caseId: string, body: unknown, err: Error, ms: number): Decision {
  // cite the first document id we can find, if any
  let ids: string[] = [];
  try {
    const nc = normalizeInput(body);
    ids = nc.docs.filter((d) => !d.syntheticId).slice(0, 1).map((d) => d.id);
  } catch {
    ids = [];
  }
  return {
    case_id: caseId,
    decision: "escalate",
    reason_code: "ENGINE_ERROR",
    evidence_ids: ids,
    evidence: [...ids],
    missing_fields: [],
    flagged_claims: [],
    decisive_issue: "The engine could not evaluate this case safely.",
    explanation: "The case could not be evaluated automatically, so it was routed to a human reviewer instead of guessing.",
    simulated_actions: ["SIMULATED: case routed to the human review queue (engine error)"],
    trace: [`error: ${err.message.slice(0, 200)}`],
    meta: { engine: ENGINE_VERSION, extraction: "heuristic", latency_ms: ms },
  };
}
