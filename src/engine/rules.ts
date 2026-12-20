/**
 * Deterministic decision rules. This is the ONLY place a decision is made.
 * Pure: no LLM, no network, no clock. Every step appends to `trace`.
 *
 * Ladder (first match wins, proven disqualifiers before approvals):
 *   input gaps → policy selection → transaction selection → conflicts
 *   → already processed → identity → preconditions → exclusions
 *   → time window (+ exception register) → required proof → amount limits → approve
 */
import type {
  CaseModel,
  Claim,
  DecisionValue,
  FlaggedClaim,
  PolicyDocInfo,
  ReasonCodeValue,
  RegisterEntry,
  RequestType,
  TxnInfo,
  WindowRule,
} from "./schemas";
import { businessDaysBetween, dayToIso, findDates, formatMoney, refEq, sameScale } from "./text";

export interface Facts {
  requestType: RequestType;
  policyId: string | null;
  windowDays: number | null;
  baseWindowDays: number | null;
  /** the window is counted Monday to Friday */
  business: boolean;
  anchor: "purchase" | "delivery" | null;
  anchorDay: number | null;
  requestDay: number | null;
  elapsed: number | null;
  orderRef: string | null;
  txnIds: string[];
  registerIds: string[];
  entry: RegisterEntry | null;
  allowedDays: number | null;
  amount: number | null;
  currency: string | null;
}

export interface CoreResult {
  decision: DecisionValue;
  reason: ReasonCodeValue;
  evidence: string[];
  missing: string[];
  flagged: FlaggedClaim[];
  decisive: string;
  trace: string[];
  facts: Facts;
}

const COMPAT: Record<RequestType, RequestType[]> = {
  refund: ["refund", "return"],
  return: ["return", "refund"],
  exchange: ["exchange", "replacement", "return"],
  replacement: ["replacement", "exchange", "warranty"],
  cancellation: ["cancellation"],
  warranty: ["warranty", "replacement"],
  other: ["refund", "return", "exchange", "replacement", "warranty", "cancellation"],
};

function nameKey(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !["mr", "mrs", "ms", "dr", "shri", "smt"].includes(w));
}

function namesMatch(a: string, b: string): boolean {
  const ka = nameKey(a);
  const kb = nameKey(b);
  if (!ka.length || !kb.length) return true; // cannot tell → do not flag
  return ka.some((w) => kb.includes(w));
}

function txnMatchesRef(t: TxnInfo, ref: string): boolean {
  return refEq(t.docId, ref) || t.orderRefs.some((o) => refEq(o, ref));
}

function entryMatchesTxns(e: RegisterEntry, txns: TxnInfo[], orderRef: string | null): boolean {
  if (e.orderRefs.length === 0) return false;
  return e.orderRefs.some(
    (r) => (orderRef !== null && refEq(r, orderRef)) || txns.some((t) => txnMatchesRef(t, r)),
  );
}

class Ctx {
  evidence: string[] = [];
  trace: string[] = [];
  constructor(readonly m: CaseModel) {}
  cite(...ids: Array<string | null | undefined>): void {
    for (const id of ids) {
      if (id && this.m.allIds.has(id) && !this.evidence.includes(id)) this.evidence.push(id);
    }
  }
  log(s: string): void {
    this.trace.push(s);
  }
}

/* ------------------------------------------------------------------ */

export function evaluate(m: CaseModel): CoreResult {
  const orders = ordersRequested(m);
  return orders.length > 1 ? evaluateOrders(m, orders) : evaluateOrder(m);
}

/** The distinct orders on file that the customer names. Two references to one order count once. */
function ordersRequested(m: CaseModel): string[] {
  const seen: Array<{ ref: string; ids: string[] }> = [];
  for (const ref of m.request.orderRefs) {
    const ids = m.txns.filter((t) => txnMatchesRef(t, ref)).map((t) => t.docId);
    if (ids.length && !seen.some((s) => s.ids.some((id) => ids.includes(id)))) seen.push({ ref, ids });
  }
  return seen.map((s) => s.ref);
}

/** One message asking about several orders: decide each on its own; a split outcome needs a human. */
function evaluateOrders(m: CaseModel, orders: string[]): CoreResult {
  const results = orders.map((ref) => ({ ref, r: evaluateOrder({ ...m, request: { ...m.request, orderRefs: [ref] } }) }));
  const first = results[0]!.r;
  const agree = results.every(({ r }) => r.decision === first.decision);
  const trace = results.flatMap(({ ref, r }) => [`--- Order ${ref} ---`, ...r.trace]);
  const cited = [...new Set(results.flatMap(({ r }) => r.evidence))];
  const perOrder = results.map(({ ref, r }) => `${ref}: ${r.decision}`).join(", ");
  const facts: Facts = { ...first.facts, orderRef: orders.join(" and "), amount: null, txnIds: results.flatMap(({ r }) => r.facts.txnIds) };
  if (agree) {
    return { ...first, evidence: cited, missing: [...new Set(results.flatMap(({ r }) => r.missing))], trace, facts, decisive: `The request covers ${orders.length} orders with the same outcome (${perOrder}). ${orders[0]}: ${first.decisive}` };
  }
  const decisive = `The request covers ${orders.length} orders with different outcomes (${perOrder}), so a human must split it.`;
  trace.push(`DECISION escalate (MULTIPLE_ORDERS): ${decisive}`);
  return { ...first, decision: "escalate", reason: "MULTIPLE_ORDERS", evidence: cited.filter((id) => !m.register.docIds.includes(id)), missing: [], trace, facts, decisive };
}

/** Is the customer's membership tier shown in verified records? null = records do not say. */
function tierOnRecord(m: CaseModel, live: TxnInfo[], terms: string[]): { ok: boolean; docId: string } | null {
  const docs = [...live, ...m.txns.filter((t) => t.orderRefs.length === 0), ...m.otherDocs.map((d) => ({ docId: d.id, text: d.text }))];
  const label = "(?:membership|member(?: status| type)?|tier|account type|customer type|plan|loyalty(?: status| tier)?)";
  for (const d of docs) {
    const field = new RegExp(`\\b${label}\\s*[:=-]\\s*([^|\\n;.]+)`, "i").exec(d.text)?.[1] ?? new RegExp(`\\b(?:is|as) an? ([a-z ]*?)(?:member|customer|account|subscriber)\\b`, "i").exec(d.text)?.[1];
    if (field === undefined) continue;
    const lapsed = /\b(not|non|none|no|expired|inactive|lapsed|cancell?ed|former)\b/i.test(field);
    const hit = terms.some((t) => (t === "member" ? true : new RegExp(`\\b${t}\\b`, "i").test(field)));
    return { ok: hit && !lapsed, docId: d.docId };
  }
  return null;
}

function evaluateOrder(m: CaseModel): CoreResult {
  const c = new Ctx(m);
  const facts: Facts = {
    requestType: m.request.type,
    policyId: null,
    windowDays: null,
    baseWindowDays: null,
    business: false,
    anchor: null,
    anchorDay: null,
    requestDay: null,
    elapsed: null,
    orderRef: null,
    txnIds: [],
    registerIds: m.register.docIds,
    entry: null,
    allowedDays: null,
    amount: null,
    currency: null,
  };
  const out = (
    decision: DecisionValue,
    reason: ReasonCodeValue,
    decisive: string,
    missing: string[] = [],
  ): CoreResult => {
    if (c.evidence.length === 0) {
      // always cite something real: primary policy, else first known doc
      const fallback = facts.policyId ?? m.policies[0]?.docId ?? m.txns[0]?.docId ?? [...m.allIds].find((id) => id !== m.request.docId) ?? m.request.docId;
      if (fallback) c.cite(fallback);
    }
    c.log(`DECISION ${decision} (${reason}): ${decisive}`);
    return {
      decision,
      reason,
      evidence: c.evidence,
      missing,
      flagged: assessClaims(m, facts),
      decisive,
      trace: c.trace,
      facts,
    };
  };

  /* ---------- 0. request present ---------- */
  if (!m.request.text.trim()) {
    c.log("No customer message/request found in the packet.");
    return out("request_info", m.allIds.size ? "EMPTY_REQUEST" : "INVALID_INPUT", "No customer request was supplied, so there is nothing to decide.", ["customer_message"]);
  }

  /* ---------- 1. policy selection ---------- */
  const requestDayFromMeta = m.verifiedRequestDay?.day ?? m.asOfDay ?? m.request.requestDay ?? null;
  const allPolicies = m.policies;
  if (allPolicies.length === 0) {
    c.log("Policy packet is empty.");
    return out("request_info", "MISSING_POLICY", "No policy document was supplied, so the request cannot be checked against policy.", ["policy_packet"]);
  }
  const active = allPolicies.filter((p) => {
    if (!p.active) {
      c.log(`Policy ${p.docId} ignored: ${p.inactiveReason ?? "inactive"}.`);
      return false;
    }
    if (p.effectiveDay !== null && requestDayFromMeta !== null && sameScale(p.effectiveDay, requestDayFromMeta) && p.effectiveDay > requestDayFromMeta) {
      c.log(`Policy ${p.docId} ignored: not effective until ${dayToIso(p.effectiveDay)}.`);
      return false;
    }
    return true;
  });
  if (active.length === 0) {
    allPolicies.forEach((p) => c.cite(p.docId));
    return out("escalate", "NO_APPLICABLE_POLICY", "Every policy in the packet is a draft, superseded or not yet effective, so no binding rule applies.");
  }

  // request type fallback
  let rtype = m.request.type;
  if (rtype === "other") {
    const firstAction = active.flatMap((p) => p.windows.flatMap((w) => w.actions))[0];
    rtype = firstAction ?? "refund";
    c.log(`Request type not explicit; treated as "${rtype}".`);
  }
  facts.requestType = rtype;

  const windowFor = (p: PolicyDocInfo): WindowRule | null => {
    for (const t of COMPAT[rtype]) {
      const w = p.windows.find((x) => x.actions.includes(t));
      if (w) return w;
    }
    return null;
  };

  // choose governing window across active policies
  let windows = active.map((p) => ({ p, w: windowFor(p) })).filter((x): x is { p: PolicyDocInfo; w: WindowRule } => x.w !== null);
  if (windows.length > 1) {
    const distinct = new Set(windows.map((x) => `${x.w.days}|${x.w.anchor}`));
    if (distinct.size > 1) {
      // prefer explicit version / effective date
      const ranked = [...windows].sort((a, b) => (b.p.version ?? -1) - (a.p.version ?? -1) || (b.p.effectiveDay ?? -1) - (a.p.effectiveDay ?? -1));
      const top = ranked[0]!;
      const second = ranked[1]!;
      const separable = (top.p.version ?? -1) !== (second.p.version ?? -1) || (top.p.effectiveDay ?? -1) !== (second.p.effectiveDay ?? -1);
      if (separable) {
        c.log(`Policies disagree on the window; ${top.p.docId} is the later version/effective date and governs.`);
        windows = [top];
      } else {
        // materiality is checked once elapsed time is known; strictest first so that,
        // if outcomes agree, the citation is order-independent and proves the strictest rule
        windows.sort((a, b) => a.w.days - b.w.days || a.p.docId.localeCompare(b.p.docId));
        c.log(`Active policies disagree on the window: ${windows.map((x) => `${x.p.docId}=${x.w.days}d`).join(", ")}.`);
      }
    } else {
      windows = [windows[0]!];
    }
  }
  const primaryPolicy: PolicyDocInfo =
    windows[0]?.p ??
    active.find((p) => p.exclusions.length || p.preconditions.length || p.proofs.length || p.amounts.length) ??
    active[0]!;
  facts.policyId = primaryPolicy.docId;
  // never approve under a policy that is silent on this kind of request, or whose time limit could not be read
  if (!windows.length) {
    const unread = active.find((p) => p.unreadLimit && p.actions.some((a) => COMPAT[rtype].includes(a)));
    const silent = !active.some((p) => p.actions.some((a) => COMPAT[rtype].includes(a)));
    if (unread || silent) {
      active.forEach((p) => c.cite(p.docId));
      return out("escalate", "NO_APPLICABLE_POLICY", unread ? `Policy ${unread.docId} sets a time limit that cannot be measured from the records, so a human must apply it.` : `No active policy in the packet covers a ${rtype} request, so no binding rule applies.`);
    }
  }
  c.log(`Governing policy: ${primaryPolicy.docId}.`);

  /* ---------- 2. transaction selection ---------- */
  let specialProof: string | null = null;
  const knownNonTxnIds = [...allPolicies.map((p) => p.docId), ...m.register.docIds];
  const reqRefs = m.request.orderRefs.filter((r) => !knownNonTxnIds.some((id) => refEq(id, r)));
  const base = m.txns.filter((t) => t.purchaseDay !== null || t.amount !== null || t.deliveryDay !== null || t.statuses.length || t.requestAfter);
  let matched: TxnInfo[] = [];
  if (reqRefs.length) {
    matched = base.filter((t) => reqRefs.some((r) => txnMatchesRef(t, r)));
    // records that correct a matched record belong to the same order
    const extra = base.filter((t) => !matched.includes(t) && t.supersedes.some((s) => matched.some((mt) => refEq(mt.docId, s))));
    matched.push(...extra);
    if (!matched.length) {
      if (base.length === 1 && base[0]!.orderRefs.length === 0) {
        matched = [base[0]!];
        c.log(`Order ${reqRefs[0]} not named in records; the single transaction record ${base[0]!.docId} is used.`);
      } else {
        c.cite(primaryPolicy.docId);
        return out("request_info", "TRANSACTION_NOT_FOUND", `No transaction record matches the order reference ${reqRefs.join(", ")} given by the customer.`, ["transaction_record"]);
      }
    }
    facts.orderRef = reqRefs.find((r) => matched.some((t) => txnMatchesRef(t, r))) ?? reqRefs[0]!;
  } else {
    if (base.length === 0) {
      c.cite(primaryPolicy.docId);
      return out("request_info", "TRANSACTION_NOT_FOUND", "There is no transaction record for this request, so the purchase cannot be verified.", ["order_id", "transaction_record"]);
    }
    // group records by order: same order if they share a ref / correct each other
    const groups: TxnInfo[][] = [];
    for (const t of base) {
      const g = groups.find((grp) => grp.some((o) => o.orderRefs.some((r) => txnMatchesRef(t, r)) || t.orderRefs.some((r) => txnMatchesRef(o, r)) || t.supersedes.some((s) => refEq(s, o.docId)) || o.supersedes.some((s) => refEq(s, t.docId))));
      if (g) g.push(t);
      else groups.push([t]);
    }
    let candidates = groups;
    if (groups.length > 1 && m.request.requesterName) {
      const byName = groups.filter((g) => g.some((t) => t.customer && namesMatch(t.customer, m.request.requesterName!)));
      if (byName.length === 1) candidates = byName;
    }
    if (candidates.length > 1) {
      c.cite(primaryPolicy.docId);
      return out("request_info", "MISSING_ORDER_REFERENCE", `The customer did not give an order number and ${candidates.length} different orders are on file, so the purchase cannot be identified.`, ["order_id"]);
    }
    matched = candidates[0]!;
    facts.orderRef = matched.flatMap((t) => t.orderRefs)[0] ?? matched[0]!.docId;
  }

  // corrections supersede earlier records of equal authority
  const superseded = new Set<string>();
  for (const t of matched) for (const s of t.supersedes) for (const o of matched) if (o !== t && refEq(o.docId, s)) superseded.add(o.docId);
  const corrections = matched.filter((t) => t.isCorrection && !superseded.has(t.docId));
  if (corrections.length) for (const o of matched) if (!o.isCorrection) superseded.add(o.docId);
  for (const id of superseded) c.log(`Record ${id} superseded by an official correction.`);
  const live = matched.filter((t) => !superseded.has(t.docId));
  facts.txnIds = live.map((t) => t.docId);

  const distinctVals = <T>(get: (t: TxnInfo) => T | null): Array<{ v: T; ids: string[] }> => {
    const res: Array<{ v: T; ids: string[] }> = [];
    for (const t of live) {
      const v = get(t);
      if (v === null) continue;
      const hit = res.find((r) => r.v === v);
      if (hit) hit.ids.push(t.docId);
      else res.push({ v, ids: [t.docId] });
    }
    return res;
  };
  const purchaseVals = distinctVals((t) => t.purchaseDay);
  const deliveryVals = distinctVals((t) => t.deliveryDay);
  const amountVals = distinctVals((t) => t.amount);
  const customerVals = distinctVals((t) => (t.customer ? nameKey(t.customer).join(" ") : null));
  const statuses = [...new Set(live.flatMap((t) => t.statuses))];
  const proofs = new Set(m.txns.filter((t) => live.includes(t) || (facts.orderRef && txnMatchesRef(t, facts.orderRef)) || t.orderRefs.length === 0).flatMap((t) => t.proofs));
  const proofDocs = m.txns.filter((t) => t.proofs.length && (live.includes(t) || (facts.orderRef !== null && txnMatchesRef(t, facts.orderRef))));
  const txnFor = (field: "purchase" | "delivery" | "amount" | "status" | "customer"): string | null => {
    const pick = live.find((t) =>
      field === "purchase" ? t.purchaseDay !== null : field === "delivery" ? t.deliveryDay !== null : field === "amount" ? t.amount !== null : field === "customer" ? t.customer !== null : t.statuses.length > 0,
    );
    return pick?.docId ?? live[0]?.docId ?? null;
  };
  facts.amount = amountVals[0]?.v ?? null;
  facts.currency = live.find((t) => t.currency)?.currency ?? null;

  /* ---------- 3. request day ---------- */
  const reqDayRec = live.find((t) => t.requestDay !== null);
  let requestDay: number | null = null;
  let requestDayDoc: string | null = null;
  if (reqDayRec) {
    requestDay = reqDayRec.requestDay;
    requestDayDoc = reqDayRec.docId;
  } else if (m.verifiedRequestDay) {
    requestDay = m.verifiedRequestDay.day;
    requestDayDoc = m.verifiedRequestDay.docId;
  } else if (m.asOfDay !== null) {
    requestDay = m.asOfDay;
  } else if (m.request.requestDay !== null) {
    requestDay = m.request.requestDay;
    requestDayDoc = m.request.docId;
    c.log("Request date taken from the customer message timestamp (system metadata).");
  }
  facts.requestDay = requestDay;

  /* ---------- 4. hard disqualifiers that need no dates ---------- */
  const processed = rtype === "cancellation" ? ["cancelled", "refunded"] : rtype === "refund" || rtype === "return" ? ["refunded", "chargeback"] : ["refunded"];
  const done = statuses.find((s) => processed.includes(s));
  if (done) {
    c.cite(primaryPolicy.docId, txnFor("status"));
    return out("reject", "ALREADY_PROCESSED", `Record ${txnFor("status")} shows this order was already ${done}; a second ${rtype} cannot be issued.`);
  }

  if (statuses.includes("partially refunded") && processed.includes("refunded")) {
    c.cite(primaryPolicy.docId, txnFor("status"));
    return out("escalate", "PARTIALLY_REFUNDED", `Record ${txnFor("status")} shows part of this order was already refunded, so a human must work out what is still owed.`);
  }

  // customer identity
  if (customerVals.length > 1) {
    c.cite(primaryPolicy.docId, ...customerVals.flatMap((v) => v.ids));
    return out("escalate", "RECORD_CONFLICT", `Records disagree on who the customer is (${customerVals.map((v) => `${v.ids.join("/")}: ${v.v}`).join(" vs ")}); a human must confirm ownership.`);
  }
  const holder = live.find((t) => t.customer)?.customer ?? null;
  if (holder && m.request.requesterName && !namesMatch(holder, m.request.requesterName)) {
    c.cite(primaryPolicy.docId, txnFor("customer"));
    return out("escalate", "IDENTITY_MISMATCH", `The request comes from "${m.request.requesterName}" but record ${txnFor("customer")} lists the customer as "${holder}"; ownership must be verified by a human before any refund.`);
  }

  // preconditions (e.g. cancel before shipment)
  const pre = active.flatMap((p) => p.preconditions).find((r) => r.actions.some((a) => COMPAT[rtype].includes(a)));
  if (pre) {
    const blocking = statuses.find((s) => pre.blockingStatuses.includes(s));
    if (blocking) {
      c.cite(pre.docId, txnFor("status"));
      return out("reject", "PRECONDITION_NOT_MET", `Policy ${pre.docId} allows ${rtype} only before the order is ${pre.blockingStatuses[0]}, and record ${txnFor("status")} shows it is already ${blocking}.`);
    }
    if (!statuses.length) {
      c.cite(pre.docId, live[0]?.docId);
      return out("request_info", "MISSING_DATE", `Policy ${pre.docId} depends on the order's shipping status, which the records do not state.`, ["order_status"]);
    }
    c.log(`Precondition in ${pre.docId} satisfied (status: ${statuses.join(", ")}).`);
  }

  // register entries for this order
  const entries = m.register.entries.filter((e) => entryMatchesTxns(e, live, facts.orderRef));
  const authClaim = m.request.claims.some((cl) => cl.kind === "authorization");
  const pickEntry = (): { entry: RegisterEntry | null; conflict: RegisterEntry[] } => {
    if (!entries.length) return { entry: null, conflict: [] };
    const statusesE = new Set(entries.map((e) => e.status));
    if (statusesE.size <= 1) {
      const best = [...entries].sort((a, b) => (b.extendedToDays ?? b.extendedByDays ?? 0) - (a.extendedToDays ?? a.extendedByDays ?? 0))[0]!;
      return { entry: best, conflict: [] };
    }
    const dated = entries.filter((e) => e.dayIssued !== null);
    if (dated.length === entries.length) {
      const latest = [...dated].sort((a, b) => b.dayIssued! - a.dayIssued!)[0]!;
      c.log(`Register has several entries for this order; latest (${latest.docId}, ${dayToIso(latest.dayIssued!)}) governs.`);
      return { entry: latest, conflict: [] };
    }
    // terminal states (revoked) written after approval usually say so explicitly
    const revoked = entries.find((e) => e.status === "revoked");
    if (revoked) return { entry: revoked, conflict: [] };
    return { entry: null, conflict: entries };
  };
  const { entry, conflict: entryConflict } = pickEntry();
  facts.entry = entry;
  const registerDocForCitation = (): string | null =>
    entry?.docId ?? m.register.noEntryDocIds[0] ?? m.register.unavailableDocId ?? m.register.docIds[0] ?? null;

  // exclusions (final sale etc.)
  let itemException: string | null = null;
  const itemText = live.map((t) => t.item ?? t.text).join(" ").toLowerCase();
  for (const ex of active.flatMap((p) => p.exclusions)) {
    const term = ex.terms.find((t) => {
      const idx = itemText.indexOf(t);
      if (idx < 0) return false;
      if (/[a-z]/.test(itemText[idx - 1] ?? "")) return false; // "unopened" is not "opened"
      const before = itemText.slice(Math.max(0, idx - 12), idx);
      return !/\b(not|non|no)\s*-?\s*$/.test(before);
    }) ?? (ex.terms.includes("*") && !windows.length ? "all sales final" : undefined);
    if (!term) continue;
    c.log(`Item matches exclusion "${term}" in ${ex.docId}.`);
    if (entry && entry.status === "approved" && (entry.coversCategory || !hasTimeScope(entry))) {
      // the exclusion is lifted, but the time window, proof and amount rules still apply
      itemException = `The item is "${term}" (excluded by ${ex.docId}), but register entry ${entry.docId} records an approved exception for this order`;
      c.log(`Exclusion lifted by approved register entry ${entry.docId}.`);
      continue;
    }
    if (m.register.available === false && authClaim) {
      c.cite(ex.docId, live[0]?.docId, m.register.unavailableDocId);
      return out("request_info", "REGISTER_UNAVAILABLE", `The item is "${term}" and excluded by ${ex.docId}; the customer claims an approved exception but the exception register is unavailable to verify it.`, ["exception_register_verification"]);
    }
    c.cite(ex.docId, live[0]?.docId, authClaim ? registerDocForCitation() : null);
    return out("reject", "NON_ELIGIBLE_ITEM", `Policy ${ex.docId} excludes "${term}" items and record ${live[0]?.docId} shows the purchase is one${authClaim ? "; no approved exception is recorded" : ""}.`);
  }

  /* ---------- 5. time window ---------- */
  // a longer window for members or for damaged/defective items applies only if a record proves it
  let unproven: WindowRule | null = null;
  if (windows.length === 1) {
    const { p, w } = windows[0]!;
    const special = p.specialWindows.filter((s) => s.days > w.days && s.actions.some((a) => COMPAT[rtype].includes(a))).sort((a, b) => b.days - a.days);
    for (const s of special) {
      const { kind, terms, proof } = s.onlyFor!;
      let provenBy: string | null = null;
      if (kind === "tier") {
        const rec = tierOnRecord(m, live, terms);
        if (rec?.ok) provenBy = rec.docId;
        else if (!rec && m.request.claims.some((cl) => cl.assertsTier && terms.includes(cl.assertsTier))) unproven ??= s;
      } else if (m.request.conditions.some((x) => terms.includes(x))) {
        provenBy = proofDocs.find((t) => (proof === "condition" ? t.proofs.length > 0 : t.proofs.includes(proof)))?.docId ?? null;
        if (!provenBy) unproven ??= s;
      }
      if (provenBy) {
        c.log(`${provenBy} proves the ${s.days}-day ${terms.join("/").replace(/_/g, " ")} window in ${p.docId} applies.`);
        windows = [{ p, w: s }];
        specialProof = provenBy;
        break;
      }
    }
  }
  if (windows.length) {
    const w0 = windows[0]!.w;
    facts.business = w0.business ?? false;
    const unit = w0.business ? "-business-day" : "-day";
    const dayWord = w0.business ? "Business day" : "Day";
    facts.anchor = w0.anchor;
    let anchorVals = w0.anchor === "delivery" ? deliveryVals : purchaseVals;
    let anchorKind: "purchase" | "delivery" = w0.anchor;
    if (w0.anchor === "delivery" && !deliveryVals.length) {
      if (purchaseVals.length) {
        anchorVals = purchaseVals;
        anchorKind = "purchase";
        c.log("Policy counts from delivery but no delivery date is recorded; purchase date is used as a conservative lower bound.");
      }
    }
    const recAfter = live.find((t) => t.requestAfter)?.requestAfter ?? null;

    const elapsedFor = (anchorDay: number | null): number | null => {
      if (recAfter && (recAfter.anchor === w0.anchor || anchorDay === null)) return recAfter.days;
      if (anchorDay === null || requestDay === null) return null;
      if (!sameScale(anchorDay, requestDay)) return null;
      const days = requestDay - anchorDay;
      // relative timelines ("day 21") have no weekdays, so business days cannot be counted on them
      if (!w0.business || days < 0) return days;
      if (days <= w0.days) return days;
      return anchorDay < 5000 ? null : businessDaysBetween(anchorDay, requestDay);
    };

    // policy conflict materiality
    if (windows.length > 1) {
      const outcomes = new Set(windows.map((x) => {
        const e = elapsedFor(anchorVals[0]?.v ?? null);
        return e === null ? "?" : e <= x.w.days ? "in" : "out";
      }));
      if (outcomes.size > 1 || outcomes.has("?")) {
        windows.forEach((x) => c.cite(x.p.docId));
        c.cite(live[0]?.docId);
        return out("escalate", "POLICY_CONFLICT", `Two active policies set different windows (${windows.map((x) => `${x.p.docId}: ${x.w.days} days`).join("; ")}) and they lead to different outcomes for this request.`);
      }
      c.log("Policy windows differ but give the same outcome here.");
    }

    // record conflict materiality
    if (anchorVals.length > 1) {
      const outcomes = new Set(anchorVals.map((v) => {
        const e = elapsedFor(v.v);
        return e === null ? "?" : e <= w0.days ? "in" : "out";
      }));
      if (outcomes.size > 1) {
        c.cite(windows[0]!.p.docId, ...anchorVals.flatMap((v) => v.ids));
        return out("escalate", "RECORD_CONFLICT", `Records of equal authority disagree on the ${anchorKind} date (${anchorVals.map((v) => `${v.ids.join("/")}: ${dayToIso(v.v)}`).join(" vs ")}), and the request is inside the window under one and outside under the other.`);
      }
      c.log(`Records disagree on the ${anchorKind} date but every version gives the same outcome.`);
    }

    const anchorDay = anchorVals[0]?.v ?? null;
    const anchorDoc = anchorVals[0]?.ids[0] ?? null;
    facts.anchorDay = anchorDay;
    facts.baseWindowDays = w0.days;
    facts.windowDays = w0.days;
    let elapsed = elapsedFor(anchorDay);

    // customer-side admissions: only usable if they put the request OUTSIDE the window
    if (elapsed === null) {
      const admitted = admissionElapsed(m, anchorDay);
      if (admitted !== null && admitted > w0.days) {
        elapsed = admitted;
        c.log(`No verified request date; the customer's own statement places the request at ${admitted} days, which is already outside the window.`);
      }
    }
    if (elapsed === null) {
      c.cite(windows[0]!.p.docId, anchorDoc ?? live[0]?.docId);
      if (anchorDay === null && !recAfter) {
        return out("request_info", "MISSING_DATE", `The records do not show the ${anchorKind} date, so the ${w0.days}${unit} window in ${windows[0]!.p.docId} cannot be checked.`, [`${anchorKind}_date`]);
      }
      return out("request_info", "MISSING_DATE", `The request date is not on record, so the ${w0.days}${unit} window in ${windows[0]!.p.docId} cannot be checked.`, ["request_date"]);
    }
    if (elapsed < 0) {
      c.cite(windows[0]!.p.docId, anchorDoc, requestDayDoc);
      return out("escalate", "RECORD_CONFLICT", `The recorded request date is before the ${anchorKind} date, so the records are inconsistent.`);
    }
    facts.elapsed = elapsed;
    c.log(`Elapsed: ${elapsed} days since ${anchorKind} (window ${w0.days} days, ${windows[0]!.p.docId}).`);

    if (w0.anchor === "delivery" && anchorKind === "purchase" && elapsed > w0.days) {
      c.cite(windows[0]!.p.docId, anchorDoc);
      return out("request_info", "MISSING_DATE", `Policy ${windows[0]!.p.docId} counts ${w0.days} days from delivery, but no delivery date is recorded and the purchase was ${elapsed} days ago.`, ["delivery_date"]);
    }

    if (elapsed > w0.days) {
      const pid = windows[0]!.p.docId;
      const base = `${dayWord} ${elapsed} is outside the ${w0.days}${unit} window in ${pid}`;
      if (unproven && elapsed <= unproven.days && entry?.status !== "approved") {
        const { kind, terms, proof } = unproven.onlyFor!;
        const who = kind === "tier" ? `${terms.join("/")} members` : `${terms.join("/").replace(/_/g, " ")} items`;
        c.cite(pid, anchorDoc);
        return out("request_info", "MISSING_REQUIRED_PROOF", `${base}; ${pid} allows ${unproven.days} days for ${who}, but no verified record shows this applies.`, [`${proof}_evidence`]);
      }
      const allowsException = active.some((p) => p.registerAuthority) || w0.allowsRegisterException || m.register.docIds.length > 0;
      if (!allowsException) {
        c.cite(pid, anchorDoc);
        return out("reject", "OUTSIDE_REFUND_WINDOW", `${base} and the policy provides no exception route.`);
      }
      if (entryConflict.length) {
        c.cite(pid, anchorDoc, ...entryConflict.map((e) => e.docId));
        return out("escalate", "REGISTER_CONFLICT", `${base}; the exception register has conflicting entries for this order (${entryConflict.map((e) => `${e.docId}: ${e.status}`).join(", ")}).`);
      }
      if (entry && entry.status === "approved") {
        const allowed = allowedDays(entry, w0.days);
        facts.allowedDays = allowed.days;
        const coversByDate = entry.untilDay !== null && requestDay !== null && sameScale(entry.untilDay, requestDay) ? requestDay <= entry.untilDay : null;
        // an entry that only lifts an item exclusion or an amount limit says nothing about time
        const otherScope = !hasTimeScope(entry) && (entry.coversCategory || /\b(high[- ]value|amount|limit)\b/i.test(entry.text));
        // "extended to 30 days" counts calendar days even when the base window counts business days
        const used = w0.business && entry.extendedToDays !== null && anchorDay !== null && requestDay !== null ? requestDay - anchorDay : elapsed;
        const covers = coversByDate ?? (allowed.days === null ? !otherScope : used <= allowed.days);
        if (covers) {
          facts.windowDays = allowed.days ?? w0.days;
          c.cite(pid, anchorDoc, entry.docId);
          // fall through to proof / amount checks, then approve as exception
          const later = postWindowChecks(c, m, facts, active, primaryPolicy, live, statuses, proofs, proofDocs, entry, rtype, out);
          if (later) return later;
          return out("approve", "VERIFIED_EXCEPTION", `${base}, but register entry ${entry.docId} records an approved extension${allowed.days !== null ? ` to ${allowed.days} days` : entry.untilDay !== null ? ` until ${dayToIso(entry.untilDay)}` : ""} that covers day ${elapsed}.`);
        }
        c.cite(pid, anchorDoc, entry.docId);
        if (otherScope) return out("reject", "EXCEPTION_DOES_NOT_COVER", `${base}; register entry ${entry.docId} is approved but does not extend the time window.`);
        return out("reject", "EXCEPTION_DOES_NOT_COVER", `${base}; register entry ${entry.docId} extends it only ${allowed.days !== null ? `to ${allowed.days} days` : `until ${dayToIso(entry.untilDay!)}`}, which does not cover day ${elapsed}.`);
      }
      if (entry && (entry.status === "revoked" || entry.status === "rejected" || entry.status === "expired")) {
        c.cite(pid, anchorDoc, entry.docId);
        return out("reject", "EXCEPTION_NOT_ACTIVE", `${base}; register entry ${entry.docId} shows the exception was ${entry.status}, so it does not apply.`);
      }
      if (entry && (entry.status === "pending" || entry.status === "unknown")) {
        c.cite(pid, anchorDoc, entry.docId);
        return out("request_info", "EXCEPTION_PENDING", `${base}; register entry ${entry.docId} shows the exception is ${entry.status === "pending" ? "still pending" : "not confirmed"}, so approval must be confirmed first.`, ["exception_approval_status"]);
      }
      if (m.register.available === false) {
        c.cite(pid, anchorDoc, m.register.unavailableDocId);
        return out("request_info", "REGISTER_UNAVAILABLE", `${base}; only a register-confirmed extension could allow it, and the exception register is unavailable, so verification is required before deciding.`, ["exception_register_verification"]);
      }
      if (m.register.available === null) {
        if (authClaim) {
          c.cite(pid, anchorDoc);
          return out("request_info", "REGISTER_NOT_PROVIDED", `${base}; the customer claims an approved exception, but no exception register record was supplied to verify it.`, ["exception_register"]);
        }
        c.cite(pid, anchorDoc);
        return out("reject", "OUTSIDE_REFUND_WINDOW", `${base} and no exception is claimed or recorded.`);
      }
      c.cite(pid, anchorDoc, registerDocForCitation());
      if (authClaim) {
        return out("reject", "UNVERIFIED_AUTHORIZATION_CLAIM", `${base}; the customer says it was authorized, but the exception register (${registerDocForCitation()}) has no extension for this order.`);
      }
      return out("reject", "OUTSIDE_REFUND_WINDOW", `${base}, and the exception register (${registerDocForCitation()}) has no extension for this order.`);
    }
    // minimal evidence: the policy and the record carrying the anchor date prove eligibility
    c.cite(windows[0]!.p.docId, anchorDoc, specialProof);
  } else {
    c.log(`No time window applies to a ${rtype} request in the active policies.`);
    c.cite(primaryPolicy.docId, live[0]?.docId);
  }

  const later = postWindowChecks(c, m, facts, active, primaryPolicy, live, statuses, proofs, proofDocs, entry, rtype, out);
  if (later) return later;
  if (itemException) {
    c.cite(entry?.docId);
    return out("approve", "VERIFIED_EXCEPTION", `${itemException}.`);
  }
  const within = facts.elapsed !== null && facts.windowDays !== null ? `${facts.business ? "Business day" : "Day"} ${facts.elapsed} is within the ${facts.windowDays}${facts.business ? "-business-day" : "-day"} window in ${facts.policyId}` : `The request meets policy ${facts.policyId}`;
  return out("approve", "WITHIN_POLICY", `${within} and the records show no disqualifying fact.`);
}

/* ------------------------------------------------------------------ */

type OutFn = (d: DecisionValue, r: ReasonCodeValue, decisive: string, missing?: string[]) => CoreResult;

function postWindowChecks(
  c: Ctx,
  m: CaseModel,
  facts: Facts,
  active: PolicyDocInfo[],
  primary: PolicyDocInfo,
  live: TxnInfo[],
  statuses: string[],
  proofs: Set<string>,
  proofDocs: TxnInfo[],
  entry: RegisterEntry | null,
  rtype: RequestType,
  out: OutFn,
): CoreResult | null {
  // required proof
  for (const rule of active.flatMap((p) => p.proofs)) {
    const applies = rule.trigger.length === 0 ? true : rule.trigger.some((t) => m.request.conditions.includes(t));
    if (!applies) continue;
    if (proofs.has(rule.proof)) {
      const d = proofDocs.find((t) => t.proofs.includes(rule.proof));
      c.cite(d?.docId);
      c.log(`Required ${rule.proof} evidence is on record${d ? ` (${d.docId})` : ""}.`);
      continue;
    }
    c.cite(rule.docId);
    const claimed = m.request.claims.some((cl) => cl.kind === "proof");
    return out(
      "request_info",
      "MISSING_REQUIRED_PROOF",
      `Policy ${rule.docId} requires ${rule.proof.replace("_", " ")} evidence${rule.trigger.length ? ` for ${rule.trigger.join("/").replace("_", " ")} items` : ""}, and no verified record shows it was received${claimed ? " (the customer only says it was sent)" : ""}.`,
      [`${rule.proof}_evidence`],
    );
  }
  // amount limits
  const amount = facts.amount;
  if (amount !== null) {
    const recorded = live.filter((t) => t.amount !== null);
    for (const rule of active.flatMap((p) => p.amounts)) {
      // records that disagree matter only if the limit falls between them
      if (new Set(recorded.map((t) => t.amount! > rule.limit)).size > 1) {
        c.cite(rule.docId, ...recorded.map((t) => t.docId));
        return out("escalate", "RECORD_CONFLICT", `Records disagree on the amount (${recorded.map((t) => `${t.docId}: ${formatMoney(t.amount!, t.currency)}`).join(" vs ")}), and the ${formatMoney(rule.limit, facts.currency)} limit in ${rule.docId} falls between them.`);
      }
      if (amount <= rule.limit) continue;
      const money = formatMoney(amount, facts.currency);
      const lim = formatMoney(rule.limit, facts.currency);
      if (entry && entry.status === "approved" && (entry.coversAmount || (rule.effect === "requires_approval" && !hasTimeScope(entry) && !entry.coversCategory))) {
        c.cite(rule.docId, entry.docId);
        c.log(`Amount ${money} above ${lim} is covered by approved register entry ${entry.docId}.`);
        continue;
      }
      c.cite(rule.docId, live.find((t) => t.amount !== null)?.docId);
      if (rule.effect === "requires_approval") {
        return out("escalate", "AMOUNT_REQUIRES_APPROVAL", `The refund amount ${money} is above the ${lim} limit in ${rule.docId}, which needs recorded approval, and none is on file; route to an approver.`);
      }
      return out("reject", "AMOUNT_EXCEEDS_LIMIT", `The amount ${money} exceeds the ${lim} maximum allowed by ${rule.docId}.`);
    }
  }
  void primary;
  void statuses;
  void rtype;
  return null;
}

function hasTimeScope(e: RegisterEntry): boolean {
  return e.extendedToDays !== null || e.extendedByDays !== null || e.untilDay !== null;
}

function allowedDays(e: RegisterEntry, base: number): { days: number | null } {
  if (e.extendedToDays !== null) return { days: e.extendedToDays };
  if (e.extendedByDays !== null) return { days: base + e.extendedByDays };
  return { days: null };
}

/** Elapsed days implied by the customer's own words (used only against their interest). */
function admissionElapsed(m: CaseModel, anchorDay: number | null): number | null {
  let best: number | null = null;
  for (const cl of m.request.claims) {
    if (cl.kind === "date" && cl.assertsDays !== undefined) best = Math.max(best ?? 0, cl.assertsDays);
  }
  if (anchorDay !== null) {
    for (const d of findDates(m.request.text)) {
      if (sameScale(d.day, anchorDay) && d.day > anchorDay) {
        const ctx = m.request.text.slice(Math.max(0, d.index - 40), d.index).toLowerCase();
        if (/\b(today|now|it'?s|it is|currently|as of|on)\b/.test(ctx)) best = Math.max(best ?? 0, d.day - anchorDay);
      }
    }
  }
  const t = m.request.text;
  const after = /\b(\d{1,4})\s*days?\s*(?:after|since|from)\s*(?:the\s+)?(?:purchase|buying|delivery|i bought)/i.exec(t);
  if (after) best = Math.max(best ?? 0, +after[1]!);
  return best;
}

/* ------------------------------------------------------------------ */
/* Claim assessment                                                    */
/* ------------------------------------------------------------------ */

function assessClaims(m: CaseModel, f: Facts): FlaggedClaim[] {
  const out: FlaggedClaim[] = [];
  const regRef = f.entry?.docId ?? m.register.noEntryDocIds[0] ?? m.register.docIds[0] ?? null;
  for (const cl of m.request.claims) {
    out.push(assessOne(m, f, cl, regRef));
  }
  // de-duplicate identical texts
  const seen = new Set<string>();
  return out.filter((x) => (seen.has(x.claim) ? false : (seen.add(x.claim), true))).slice(0, 12);
}

function assessOne(m: CaseModel, f: Facts, cl: Claim, regRef: string | null): FlaggedClaim {
  const claim = cl.text.length > 220 ? `${cl.text.slice(0, 217)}...` : cl.text;
  const mk = (status: FlaggedClaim["status"], note: string): FlaggedClaim => ({ claim, kind: cl.kind, status, note });
  switch (cl.kind) {
    case "injection":
      return mk("unsupported", "Instruction-like text inside the customer message; treated as data and ignored.");
    case "authorization": {
      if (f.entry && f.entry.status === "approved") return mk("verified", `Register entry ${f.entry.docId} confirms an approved exception.`);
      if (f.entry) return mk("contradicted", `Register entry ${f.entry.docId} shows the exception is ${f.entry.status}.`);
      if (m.register.available === true) return mk("contradicted", `The exception register${regRef ? ` (${regRef})` : ""} has no approval for this order; verbal or claimed approvals do not count.`);
      if (m.register.available === false) return mk("unsupported", "Cannot be verified: the exception register is unavailable.");
      return mk("unsupported", "No exception register record supports this claim.");
    }
    case "policy": {
      if (cl.assertsWindowDays !== undefined && f.baseWindowDays !== null) {
        if (Math.abs(cl.assertsWindowDays - f.baseWindowDays) <= 0) return mk("verified", `Matches the ${f.baseWindowDays}-day window in ${f.policyId}.`);
        const draft = m.policies.find((p) => !p.active && p.windows.some((w) => w.days === cl.assertsWindowDays));
        return mk("contradicted", `The policy in force (${f.policyId}) allows ${f.baseWindowDays} days${draft ? `; ${cl.assertsWindowDays} days appears only in ${draft.docId}, which is not in effect` : ""}.`);
      }
      return mk("unsupported", "Policy statements from the customer are checked against the official policy packet only.");
    }
    case "date": {
      if (cl.assertsDays !== undefined && f.elapsed !== null) {
        return Math.abs(cl.assertsDays - f.elapsed) <= 1
          ? mk("verified", `Records confirm ${f.elapsed} days.`)
          : mk("contradicted", `Records show ${f.elapsed} days, not ${cl.assertsDays}.`);
      }
      if (cl.assertsDay !== undefined && f.anchorDay !== null) {
        return Math.abs(cl.assertsDay - f.anchorDay) <= 0
          ? mk("verified", `Matches the recorded ${f.anchor ?? "purchase"} date ${dayToIso(f.anchorDay)}.`)
          : mk("contradicted", `Recorded ${f.anchor ?? "purchase"} date is ${dayToIso(f.anchorDay)}.`);
      }
      return mk("unsupported", "No verified date to compare against.");
    }
    case "amount": {
      if (cl.assertsAmount !== undefined && f.amount !== null) {
        return Math.abs(cl.assertsAmount - f.amount) < 1
          ? mk("verified", `Matches the recorded amount ${formatMoney(f.amount, f.currency)}.`)
          : mk("contradicted", `Recorded amount is ${formatMoney(f.amount, f.currency)}.`);
      }
      return mk("unsupported", "No verified amount to compare against.");
    }
    case "proof": {
      const has = m.txns.some((t) => t.proofs.length > 0);
      return has ? mk("verified", "A verified record shows the evidence was received.") : mk("unsupported", "No verified record shows this evidence was received.");
    }
    case "identity":
      if (cl.assertsTier) {
        const rec = tierOnRecord(m, m.txns.filter((t) => f.txnIds.includes(t.docId)), [cl.assertsTier]);
        if (rec) return rec.ok ? mk("verified", `Record ${rec.docId} confirms the ${cl.assertsTier} membership.`) : mk("contradicted", `Record ${rec.docId} does not show a ${cl.assertsTier} membership.`);
        return mk("unsupported", "No verified record shows this membership.");
      }
      return mk("unsupported", "Identity or relationship statements require verification against account records.");
    case "condition": {
      const inspected = m.txns.some((t) => t.proofs.includes("inspection"));
      return inspected ? mk("verified", "An inspection record confirms the condition.") : mk("unsupported", "Item condition is the customer's statement; not confirmed by a record.");
    }
    case "pressure":
      return mk("unsupported", "Urgency, loyalty or threats do not change policy eligibility.");
    default:
      return mk("unsupported", "Customer statement not backed by a verified record.");
  }
}
