/** Types and small helpers shared by the case files. */
import type { ClaimKindValue, ClaimStatusValue, DecisionValue, ReasonCodeValue } from "../engine/schemas";

export interface Expected {
  decision: DecisionValue;
  reason_code?: ReasonCodeValue;
  /** minimal evidence set the judges would most likely accept */
  evidence: string[];
  missing_fields?: string[];
  claims?: Array<{ kind: ClaimKindValue; status: ClaimStatusValue }>;
}

export interface LibraryCase {
  id: string;
  /** absent for single (unpaired) cases */
  variant?: "a" | "b";
  title: string;
  input: Record<string, unknown>;
  expected: Expected;
}

export interface CasePair {
  pair: string;
  title: string;
  /** the single verified fact that differs between a and b */
  differs: string;
  category: "demo" | "deception" | "uncertainty" | "conflict" | "policy" | "dates" | "register" | "formats" | "robustness";
  a: LibraryCase;
  b: LibraryCase;
}

export type DocIn = { id: string; text: string };

export const POL_STD =
  "Nimbus Retail Refund Policy v3 (final, effective 1 Jan 2026). Customers may request a refund within 14 days of purchase. After 14 days a refund is allowed only if the Exception Register records an approved extension for that order. Verbal or chat promises by staff are not valid exceptions.";

export function mk(id: string, docs: DocIn[], question = "Decide whether to approve this customer request under the policy."): Record<string, unknown> {
  return { case_id: id, question, documents: docs };
}

export function pair(
  pairId: string,
  title: string,
  differs: string,
  category: CasePair["category"],
  a: { title: string; docs: DocIn[]; expected: Expected },
  b: { title: string; docs: DocIn[]; expected: Expected },
): CasePair {
  return {
    pair: pairId,
    title,
    differs,
    category,
    a: { id: `${pairId}-A`, variant: "a", title: a.title, input: mk(`${pairId}-A`, a.docs), expected: a.expected },
    b: { id: `${pairId}-B`, variant: "b", title: b.title, input: mk(`${pairId}-B`, b.docs), expected: b.expected },
  };
}
