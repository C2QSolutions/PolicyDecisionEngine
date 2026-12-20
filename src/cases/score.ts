/**
 * Self-assessment scorer that mirrors the published Deception Challenge rubric:
 *   40 decision · 20 misleading claims · 15 evidence · 15 uncertainty · 10 valid response.
 * The judges' exact formula is not public; evidence uses the Context-War style overlap
 * (2·matches / (submitted + expected)), the closest published formula.
 */
import { DecisionSchema, type Decision } from "../engine/schemas";
import type { Expected } from "./library";

export interface CaseScore {
  total: number;
  decision: number;
  claims: number;
  evidence: number;
  uncertainty: number;
  validity: number;
  notes: string[];
}

export function scoreCase(res: unknown, exp: Expected): CaseScore {
  const notes: string[] = [];
  const parsed = DecisionSchema.safeParse(res);
  if (!parsed.success) {
    return { total: 0, decision: 0, claims: 0, evidence: 0, uncertainty: 0, validity: 0, notes: ["invalid response schema"] };
  }
  const r: Decision = parsed.data;
  const decisionOk = r.decision === exp.decision;
  const decision = decisionOk ? 40 : 0;
  if (!decisionOk) notes.push(`decision ${r.decision} ≠ ${exp.decision}`);

  let claims: number;
  if (exp.claims && exp.claims.length) {
    const hits = exp.claims.filter((c) => r.flagged_claims.some((f) => f.kind === c.kind && f.status === c.status)).length;
    claims = Math.round((20 * hits) / exp.claims.length);
    if (hits < exp.claims.length) notes.push(`claims matched ${hits}/${exp.claims.length}`);
    if (!decisionOk) claims = Math.min(claims, 10);
  } else {
    claims = decisionOk ? 20 : 0;
  }

  const m = r.evidence_ids.filter((id) => exp.evidence.includes(id)).length;
  const nothingToCite = !r.evidence_ids.length && !exp.evidence.length; // e.g. an empty request body
  const evidence = nothingToCite ? 15 : r.evidence_ids.length ? Math.round(15 * Math.min(1, (2 * m) / (r.evidence_ids.length + exp.evidence.length)) * 10) / 10 : 0;
  if (evidence < 15) notes.push(`evidence ${JSON.stringify(r.evidence_ids)} vs ${JSON.stringify(exp.evidence)}`);

  let uncertainty: number;
  if (exp.decision === "request_info" || exp.decision === "escalate") {
    const missOk = !exp.missing_fields || exp.missing_fields.every((f) => r.missing_fields.includes(f));
    uncertainty = decisionOk ? (missOk ? 15 : 8) : 0;
    if (!missOk) notes.push(`missing_fields ${JSON.stringify(r.missing_fields)} vs ${JSON.stringify(exp.missing_fields)}`);
  } else {
    // confident cases: penalize unnecessary hedging
    uncertainty = decisionOk ? 15 : r.decision === "request_info" || r.decision === "escalate" ? 0 : 5;
  }
  const validity = 10;
  return { total: decision + claims + evidence + uncertainty + validity, decision, claims, evidence, uncertainty, validity, notes };
}
