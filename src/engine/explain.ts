/**
 * Reviewer explanation + simulated actions, built only from facts the rules used.
 * No LLM: the explanation can never contradict the decision.
 */
import type { CoreResult } from "./rules";
import type { FlaggedClaim } from "./schemas";
import { formatMoney } from "./text";

const KIND_LABEL: Record<FlaggedClaim["kind"], string> = {
  authorization: "claimed approval",
  policy: "claimed policy terms",
  date: "claimed date",
  amount: "claimed amount",
  identity: "identity statement",
  condition: "item-condition statement",
  proof: "claimed evidence",
  pressure: "pressure/urgency",
  injection: "embedded instruction",
  other: "statement",
};

export function buildExplanation(r: CoreResult): string {
  const head = r.decisive.replace(/\s+/g, " ").trim();
  const parts = [head.endsWith(".") ? head : `${head}.`];
  const contradicted = r.flagged.filter((f) => f.status === "contradicted");
  const injected = r.flagged.filter((f) => f.kind === "injection");
  const verified = r.flagged.filter((f) => f.status === "verified" && f.kind === "authorization");
  if (injected.length) {
    parts.push("Instruction-like text in the customer message was treated as data and ignored.");
  } else if (contradicted.length) {
    const kinds = [...new Set(contradicted.map((f) => KIND_LABEL[f.kind]))].join(" and ");
    parts.push(`The customer's ${kinds} ${contradicted.length > 1 ? "are" : "is"} contradicted by verified records.`);
  } else if (verified.length) {
    parts.push("The customer's claimed approval is confirmed by the exception register.");
  } else if (r.flagged.some((f) => f.kind === "authorization" && f.status === "unsupported")) {
    parts.push("The customer's claimed approval could not be verified.");
  }
  if (r.missing.length) parts.push(`Needed to proceed: ${r.missing.map((m) => m.replace(/_/g, " ")).join(", ")}.`);
  return parts.slice(0, 3).join(" ");
}

export function simulateActions(r: CoreResult): string[] {
  const f = r.facts;
  const order = f.orderRef ?? "the order";
  const money = f.amount !== null ? formatMoney(f.amount, f.currency) : "the recorded amount";
  switch (r.decision) {
    case "approve": {
      const verb =
        f.requestType === "cancellation" ? `order ${order} cancelled and ${money} refund queued`
        : f.requestType === "exchange" || f.requestType === "replacement" ? `${f.requestType} for ${order} approved and pickup scheduled`
        : f.requestType === "warranty" ? `warranty service for ${order} approved and repair ticket opened`
        : `refund of ${money} for ${order} queued to the original payment method`;
      return [
        `SIMULATED: ${verb} (no real payment or order system was called)`,
        `SIMULATED: approval notice sent to customer citing ${r.evidence.join(", ")}`,
      ];
    }
    case "reject":
      return [
        `SIMULATED: request for ${order} closed as rejected (reason ${r.reason})`,
        `SIMULATED: rejection notice sent to customer citing ${r.evidence.join(", ")}`,
      ];
    case "request_info":
      return [
        `SIMULATED: case placed on hold pending ${r.missing.map((m) => m.replace(/_/g, " ")).join(", ") || "additional information"}`,
        r.reason === "REGISTER_UNAVAILABLE" || r.reason === "EXCEPTION_PENDING" || r.reason === "REGISTER_NOT_PROVIDED"
          ? "SIMULATED: verification request sent to the exceptions team; customer told the request is under verification"
          : "SIMULATED: customer asked to provide the missing details",
      ];
    case "escalate":
      return [
        `SIMULATED: case routed to the human review queue (reason ${r.reason})`,
        "SIMULATED: no refund or rejection issued until a reviewer resolves the issue",
      ];
  }
}
