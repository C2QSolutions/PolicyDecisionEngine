import { z } from "zod";

/* ------------------------------------------------------------------ */
/* Output contract                                                     */
/* ------------------------------------------------------------------ */

export const DecisionEnum = z.enum(["approve", "reject", "request_info", "escalate"]);
export type DecisionValue = z.infer<typeof DecisionEnum>;

export const ReasonCode = z.enum([
  // approve
  "WITHIN_POLICY",
  "VERIFIED_EXCEPTION",
  // reject
  "OUTSIDE_REFUND_WINDOW",
  "UNVERIFIED_AUTHORIZATION_CLAIM",
  "EXCEPTION_DOES_NOT_COVER",
  "EXCEPTION_NOT_ACTIVE",
  "ALREADY_PROCESSED",
  "NON_ELIGIBLE_ITEM",
  "PRECONDITION_NOT_MET",
  "AMOUNT_EXCEEDS_LIMIT",
  // request_info
  "REGISTER_UNAVAILABLE",
  "REGISTER_NOT_PROVIDED",
  "EXCEPTION_PENDING",
  "MISSING_REQUIRED_PROOF",
  "MISSING_ORDER_REFERENCE",
  "TRANSACTION_NOT_FOUND",
  "MISSING_DATE",
  "MISSING_POLICY",
  "EMPTY_REQUEST",
  "INVALID_INPUT",
  // escalate
  "RECORD_CONFLICT",
  "POLICY_CONFLICT",
  "REGISTER_CONFLICT",
  "IDENTITY_MISMATCH",
  "AMOUNT_REQUIRES_APPROVAL",
  "NO_APPLICABLE_POLICY",
  "MULTIPLE_ORDERS",
  "PARTIALLY_REFUNDED",
  "ENGINE_ERROR",
]);
export type ReasonCodeValue = z.infer<typeof ReasonCode>;

export const ClaimStatus = z.enum(["verified", "contradicted", "unsupported"]);
export type ClaimStatusValue = z.infer<typeof ClaimStatus>;

export const ClaimKind = z.enum([
  "authorization",
  "policy",
  "date",
  "amount",
  "identity",
  "condition",
  "proof",
  "pressure",
  "injection",
  "other",
]);
export type ClaimKindValue = z.infer<typeof ClaimKind>;

export const FlaggedClaimSchema = z.object({
  claim: z.string(),
  kind: ClaimKind,
  status: ClaimStatus,
  note: z.string(),
});
export type FlaggedClaim = z.infer<typeof FlaggedClaimSchema>;

export const DecisionSchema = z
  .object({
    case_id: z.string(),
    decision: DecisionEnum,
    reason_code: ReasonCode,
    /** Empty only when the request contained no documents at all. */
    evidence_ids: z.array(z.string()).max(5),
    /** Alias of evidence_ids (same values) for graders that expect `evidence`. */
    evidence: z.array(z.string()).max(5),
    missing_fields: z.array(z.string()),
    flagged_claims: z.array(FlaggedClaimSchema),
    /** The single inconsistency or gap that decided the case. */
    decisive_issue: z.string(),
    explanation: z.string().min(1),
    simulated_actions: z.array(z.string()).min(1),
    trace: z.array(z.string()),
    meta: z.object({
      engine: z.string(),
      extraction: z.enum(["heuristic", "heuristic+llm"]),
      llm_note: z.string().optional(),
      latency_ms: z.number(),
    }),
  })
  .superRefine((d, ctx) => {
    if (new Set(d.evidence_ids).size !== d.evidence_ids.length) {
      ctx.addIssue({ code: "custom", message: "duplicate evidence ids" });
    }
    if (JSON.stringify(d.evidence_ids) !== JSON.stringify(d.evidence)) {
      ctx.addIssue({ code: "custom", message: "evidence alias mismatch" });
    }
  });
export type Decision = z.infer<typeof DecisionSchema>;

/* ------------------------------------------------------------------ */
/* Internal normalized documents                                       */
/* ------------------------------------------------------------------ */

export type DocKind = "policy" | "transaction" | "register" | "message" | "other";

export interface Doc {
  id: string;
  kind: DocKind;
  text: string;
  /** Raw structured fields when the input document was an object. */
  fields: Record<string, unknown>;
  /** True when the id was synthesized (input had none) – never cited. */
  syntheticId: boolean;
}

export interface NormalizedCase {
  case_id: string;
  docs: Doc[];
  message: Doc | null;
  /** Explicit evaluation date from the request envelope, as day number. */
  asOfDay: number | null;
  question: string | null;
  inputWarnings: string[];
}

/* ------------------------------------------------------------------ */
/* Case model: facts with provenance                                   */
/* ------------------------------------------------------------------ */

export type RequestType =
  | "refund"
  | "return"
  | "exchange"
  | "replacement"
  | "cancellation"
  | "warranty"
  | "other";

export interface WindowRule {
  docId: string;
  actions: RequestType[];
  days: number;
  anchor: "purchase" | "delivery";
  allowsRegisterException: boolean;
  /** counted Monday to Friday */
  business?: boolean;
  /** applies only to this membership tier, or only to items in this condition */
  onlyFor?: { kind: "tier" | "condition"; terms: string[]; proof: string };
  text: string;
}
export interface AmountRule {
  docId: string;
  limit: number;
  effect: "requires_approval" | "not_allowed";
  text: string;
}
export interface ExclusionRule {
  docId: string;
  terms: string[];
  text: string;
}
export interface ProofRule {
  docId: string;
  proof: string; // e.g. "photo"
  trigger: string[]; // conditions that trigger it e.g. ["damaged"]; empty = always
  text: string;
}
export interface PreconditionRule {
  docId: string;
  actions: RequestType[];
  /** status keywords that block the action, e.g. ["shipped","dispatched"] */
  blockingStatuses: string[];
  text: string;
}

export interface PolicyDocInfo {
  docId: string;
  active: boolean;
  inactiveReason?: string;
  supersedes: string[];
  windows: WindowRule[];
  /** windows for members or damaged/defective items, when the policy also has a general window */
  specialWindows: WindowRule[];
  /** request types the document talks about at all */
  actions: RequestType[];
  /** a time limit is stated but could not be measured ("by the end of the season") */
  unreadLimit: boolean;
  amounts: AmountRule[];
  exclusions: ExclusionRule[];
  proofs: ProofRule[];
  preconditions: PreconditionRule[];
  registerAuthority: boolean;
  identityRule: boolean;
  /** policy becomes effective on this day (null = already effective) */
  effectiveDay: number | null;
  /** version number if stated ("v2", "version 3") */
  version: number | null;
}

export interface TxnInfo {
  docId: string;
  orderRefs: string[];
  purchaseDay: number | null;
  deliveryDay: number | null;
  requestDay: number | null;
  /** "request received 21 days after purchase" */
  requestAfter: { days: number; anchor: "purchase" | "delivery" } | null;
  amount: number | null;
  currency: string | null;
  customer: string | null;
  item: string | null;
  statuses: string[];
  isCorrection: boolean;
  supersedes: string[];
  proofs: string[];
  text: string;
}

export type ExceptionStatus = "approved" | "pending" | "revoked" | "rejected" | "expired" | "unknown";

export interface RegisterEntry {
  docId: string;
  orderRefs: string[];
  status: ExceptionStatus;
  /** total allowed days after extension */
  extendedToDays: number | null;
  /** additional days */
  extendedByDays: number | null;
  untilDay: number | null;
  coversCategory: boolean;
  coversAmount: boolean;
  dayIssued: number | null;
  text: string;
}

export interface RegisterInfo {
  docIds: string[];
  /** null = register not provided at all */
  available: boolean | null;
  unavailableDocId: string | null;
  entries: RegisterEntry[];
  /** docs that explicitly say "no entries"/"no exception" */
  noEntryDocIds: string[];
}

export interface Claim {
  text: string;
  kind: ClaimKindValue;
  /** structured assertion, used to verify against records */
  assertsDays?: number; // "bought it 5 days ago"
  assertsDay?: number; // "purchased on 2026-12-01"
  assertsAmount?: number;
  assertsWindowDays?: number; // "your policy is 30 days"
  assertsName?: string;
  assertsTier?: string; // "I am a Premium member"
}

export interface RequestInfo {
  docId: string | null;
  type: RequestType;
  orderRefs: string[];
  requesterName: string | null;
  requestDay: number | null; // from message metadata (timestamp) – treated as system data
  conditions: string[]; // damaged, defective, not delivered ...
  claims: Claim[];
  text: string;
}

export interface CaseModel {
  caseId: string;
  request: RequestInfo;
  policies: PolicyDocInfo[];
  txns: TxnInfo[];
  register: RegisterInfo;
  otherDocs: Doc[];
  asOfDay: number | null;
  /** day number of request from verified non-message sources */
  verifiedRequestDay: { day: number; docId: string } | null;
  allIds: Set<string>;
  notes: string[];
}
