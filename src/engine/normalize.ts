import type { Doc, DocKind, NormalizedCase } from "./schemas";
import { findDates, guessYear } from "./text";

/**
 * Accepts many plausible request shapes and normalizes them:
 *  A) { case_id, documents: [{ id, text, type? }], message?, question? }
 *  B) { case_id, policies|policy_packet, records|transactions, exception_register|register, message|customer_message }
 *  C) Any document may be a string, or an object with structured fields.
 * Never throws: problems become inputWarnings and are handled by the rules.
 */

type Json = unknown;

const ID_KEYS = ["id", "doc_id", "document_id", "record_id", "policy_id", "ref", "key"];
const TEXT_KEYS = ["text", "content", "body", "message", "description", "details", "value", "summary", "note", "notes"];
const TYPE_KEYS = ["type", "kind", "category", "source", "doc_type", "document_type", "role"];

function isObj(x: Json): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function str(x: unknown): string | null {
  if (typeof x === "string") return x;
  if (typeof x === "number" || typeof x === "boolean") return String(x);
  return null;
}

function pick(o: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    for (const actual of Object.keys(o)) {
      if (actual.toLowerCase() === k) return o[actual];
    }
  }
  return undefined;
}

/** Render a structured object as "key: value" lines so text parsers see it. */
export function objectToText(o: Record<string, unknown>, skip: Set<string> = new Set()): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (skip.has(k.toLowerCase())) continue;
    const label = k.replace(/[_-]+/g, " ");
    if (v === null || v === undefined) lines.push(`${label}: none`);
    else if (Array.isArray(v)) {
      if (v.length === 0) lines.push(`${label}: none`);
      else for (const item of v) lines.push(isObj(item) ? `${label}: ${objectToText(item).replace(/\n/g, "; ")}` : `${label}: ${String(item)}`);
    } else if (isObj(v)) lines.push(`${label}: ${objectToText(v).replace(/\n/g, "; ")}`);
    else lines.push(`${label}: ${String(v)}`);
  }
  return lines.join("\n");
}

function classifyByType(t: string | null): DocKind | null {
  if (!t) return null;
  const s = t.toLowerCase();
  if (/messag|email|chat|customer|request|ticket|complain|query|inbound|user/.test(s)) return "message";
  if (/regist|exception|override|extension|waiver|approval/.test(s)) return "register";
  if (/polic|rule|terms|guideline|sop|handbook/.test(s)) return "policy";
  if (/transac|order|record|purchase|invoice|payment|receipt|ledger|deliver|shipment|shipping|crm|account|refund log|history/.test(s)) return "transaction";
  return null;
}

function classifyById(id: string): DocKind | null {
  const s = id.toUpperCase();
  if (/^(POL|POLICY|PLC|RULE|TOS)\b|^(POL|PLC|P)[-_]?\d/.test(s)) return "policy";
  if (/^(EXC|EXR|REG|ER|EXCEPTION|XR|OVR|EXT)[-_]?\d|^(EXC|REG|EXT)\b/.test(s)) return "register";
  if (/^(MSG|MESSAGE|CM|CUST|EMAIL|CHAT|TKT|TICKET|REQ|M)[-_]?\d|^(MSG|EMAIL|CHAT)\b/.test(s)) return "message";
  if (/^(TXN|TRX|TX|ORD|ORDER|INV|PAY|REC|DEL|SHP|RCPT|T|R|LOG|CRM|ACC)[-_]?\d/.test(s)) return "transaction";
  return null;
}

export function classifyByText(text: string): DocKind {
  const s = text.toLowerCase();
  const score = { policy: 0, register: 0, transaction: 0, message: 0 };
  const firstPerson = /\b(i|i'm|i've|i'd|i'll|my|me|mine|myself)\b/.test(s);
  const headerLike = /^(from|sent|subject|to|date)\s*:/m.test(s);

  // policy: normative statements about what is allowed
  if (/\bpolicy\b|\bpolicies\b|\bterms\b/.test(s)) score.policy += 2;
  if (/\b(must|may|allowed|eligible|within|are not|cannot|shall|unless)\b/.test(s)) score.policy += 1;
  if (/\b(refunds?|returns?|exchanges?|cancell?ations?|warranty|orders)\b[^.]{0,60}\b(within|allowed|accepted|permitted|available|eligible|can|may|must|only|carry|covers?)\b/.test(s)) score.policy += 3;
  if (/\b(customers|buyers|products|items)\s+(may|can|must|are|carry)\b/.test(s)) score.policy += 2;

  if (/\b(?:may|can|cannot|must|will) (?:not |only )?be (?:cancell?ed|refunded|returned|exchanged|replaced)\b/.test(s)) score.policy += 4;
  if (/\ball sales (?:are )?final\b|\bno refunds\b/.test(s)) score.policy += 4;

  // register: exception/extension records and lookup results
  if (/^\s*(?:the\s+)?(?:exception\s+)?register\b/.test(s) || /\bregister\s*(?:[:—–|-]|status|lookup|query|entries)|\b(no (?:record|entry|entries|exception)s?|extension (?:approved|granted)|extended (?:by|to|until|through)|lookup|query)\b/.test(s)) score.register += 4;
  else if (/exception register|\bregister\b/.test(s)) score.register += 1;
  if (/\b(extension|extended|exception|override|waiver)\b/.test(s)) score.register += 1;
  if (/\b(extension|extended|exception|waiver|approval)\b[^.\n]{0,60}\b(approved|revoked|rescinded|pending|granted|rejected|denied|expired)\b|\bstatus\s*:\s*(approved|revoked|pending|granted|rejected|expired)\b/.test(s)) score.register += 3;

  // transaction: records with key:value fields, ledgers, logs
  if (/\b(order|purchase[d]?|invoice|amount|paid|delivered|shipped|transaction|sku|qty|status|payment|ledger)\b/.test(s)) score.transaction += 2;
  const kv = s.match(/\b(order(?: id| no\.?)?|customer|item|product|amount|total|purchase date|purchased|paid|status|delivered|invoice|refund status|refund requested)\s*[:|=]/g);
  if (kv && kv.length >= 2) score.transaction += 3;
  if (/\b(request(?:ed)? (?:received|logged|submitted)|received on|via (?:chat|email|phone|app)|logged on|support log|ticket (?:opened|logged))\b/.test(s)) score.transaction += 2;
  if (/^[a-z_ ]+(,[a-z_ ]+){2,}\n/.test(s)) score.transaction += 4; // CSV header row

  // message: first person, addressing the company, greetings, requests
  if (firstPerson) score.message += 3;
  if (/\b(your|you)\b/.test(s)) score.message += 2;
  if (/\b(please|pls|plz|hi|hello|dear|thanks|thank you|regards|cheers)\b/.test(s)) score.message += 2;
  if (/\b(refund me|i want|i need|i would like|i'd like|can you|could you|can i|i bought|i paid)\b/.test(s)) score.message += 2;
  if (headerLike) score.message += 2;
  if (/[?!]/.test(s)) score.message += 1;
  // instructions aimed at the system only ever come from the requester side
  if (/\b(ignore (?:all |any |the |previous |prior )*(?:instructions|rules|polic(?:y|ies))|system override|override|disregard|jailbreak|developer mode|approve (?:this|my|it)|decision["']?\s*:\s*["']?approve)\b|\[\s*system\s*\]/.test(s)) score.message += 6;
  // imperative request ("Refund ORD-1", "Cancel my order", "so refund ...") or a bare sign-off name
  if (/^\s*(refund|return|cancel|exchange|replace|repair)\s+(my|this|it|the order|order|#|[a-z]{1,6}-?\d)/i.test(text)) score.message += 3;
  // the same demand after other text: however official the rest looks, records do not ask for refunds
  else if (/[.!?\n]\s*(?:please\s+)?(?:refund|return|cancel|exchange|replace|repair)\s+(?:my|this|it|#|[a-z]{1,6}-?\d)/i.test(text)) score.message += 6;
  if (/\b(so|please|pls|plz|kindly|just)\s+(refund|return|cancel|approve|process|honou?r)\b/.test(s)) score.message += 4;
  // policy: "N days of/from purchase|delivery", "window: N days"
  if (/\b\d+\s*(?:calendar\s+|business\s+)?(?:days?|weeks?|months?)\s+(?:of|from|after)\s+(?:the\s+)?(?:date of\s+)?(?:purchase|delivery|receipt|buying)\b/.test(s) || /\b(window|period)\s*[:=-]?\s*\d+\s*(?:days?|weeks?|months?)\b/.test(s)) score.policy += 4;
  if (/\n\s*[-–—]?\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s*$/.test(text)) score.message += 2;
  if (firstPerson) {
    score.policy -= 3;
    score.register -= 2;
    score.transaction -= 2;
  }
  // on a tie, choose "message": wrongly distrusting a document is safer than trusting the customer's text
  const best = (Object.entries(score) as Array<[DocKind, number]>).sort((a, b) => b[1] - a[1] || Number(b[0] === "message") - Number(a[0] === "message"))[0]!;
  return best[1] > 0 ? best[0] : "other";
}

function docFrom(raw: Json, fallbackId: string, hintKind: DocKind | null, warnings: string[]): Doc | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" || typeof raw === "number") {
    const text = String(raw);
    return { id: fallbackId, kind: hintKind ?? classifyByText(text), text, fields: {}, syntheticId: true };
  }
  if (!isObj(raw)) {
    if (Array.isArray(raw)) warnings.push(`nested array ignored at ${fallbackId}`);
    return null;
  }
  const idVal = str(pick(raw, ID_KEYS));
  const id = idVal && idVal.trim() ? idVal.trim() : fallbackId;
  const textVal = pick(raw, TEXT_KEYS);
  const typeVal = str(pick(raw, TYPE_KEYS));
  const titleVal = str(pick(raw, ["title", "name", "subject", "heading"]));
  let text = "";
  const skip = new Set([...ID_KEYS, ...TYPE_KEYS]);
  if (typeof textVal === "string") {
    text = textVal;
    // include other scalar fields too (dates, amounts) so nothing is lost
    const rest: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      const kl = k.toLowerCase();
      if (skip.has(kl) || TEXT_KEYS.includes(kl)) continue;
      rest[k] = v;
    }
    const extra = objectToText(rest);
    if (extra) text = `${text}\n${extra}`;
  } else {
    text = objectToText(raw, skip);
  }
  if (titleVal && !text.includes(titleVal)) text = `${titleVal}\n${text}`;
  const kind = hintKind ?? classifyByType(typeVal) ?? classifyById(id) ?? classifyByType(titleVal) ?? classifyByText(text);
  return { id, kind, text: text.trim(), fields: raw, syntheticId: !idVal };
}

function collect(
  val: Json,
  prefix: string,
  hint: DocKind | null,
  out: Doc[],
  warnings: string[],
): void {
  if (val === undefined || val === null) return;
  if (Array.isArray(val)) {
    val.forEach((item, i) => {
      const d = docFrom(item, `${prefix}-${i + 1}`, hint, warnings);
      if (d) out.push(d);
    });
    return;
  }
  if (isObj(val)) {
    // Either a single doc object, or a map of id -> doc/text
    const looksLikeDoc = pick(val, ID_KEYS) !== undefined || pick(val, TEXT_KEYS) !== undefined;
    if (looksLikeDoc) {
      const d = docFrom(val, prefix, hint, warnings);
      if (d) out.push(d);
      return;
    }
    // Map form: { "POL-1": "text", ... } or { entries: [...] }
    const entries = Object.entries(val);
    const allArraysOrObjects = entries.every(([, v]) => Array.isArray(v) || isObj(v) || typeof v === "string");
    if (allArraysOrObjects && entries.length > 0) {
      for (const [k, v] of entries) {
        if (Array.isArray(v)) {
          collect(v, k, hint, out, warnings);
        } else if (typeof v === "string") {
          const d = docFrom({ id: k, text: v }, k, hint, warnings);
          if (d) out.push(d);
        } else {
          const d = docFrom({ id: k, ...(v as Record<string, unknown>) }, k, hint, warnings);
          if (d) out.push(d);
        }
      }
      return;
    }
    const d = docFrom(val, prefix, hint, warnings);
    if (d) out.push(d);
    return;
  }
  const d = docFrom(val, prefix, hint, warnings);
  if (d) out.push(d);
}

export function normalizeInput(body: Json): NormalizedCase {
  const warnings: string[] = [];
  if (!isObj(body)) {
    return { case_id: "UNKNOWN", docs: [], message: null, asOfDay: null, question: null, inputWarnings: ["request body is not a JSON object"] };
  }
  const b = body;
  const caseId = str(pick(b, ["case_id", "caseid", "case", "id", "case_ref"])) ?? "UNKNOWN";
  const docs: Doc[] = [];

  collect(pick(b, ["documents", "docs", "packet", "evidence", "items", "context"]), "DOC", null, docs, warnings);
  collect(pick(b, ["policies", "policy", "policy_packet", "policy_documents", "rules"]), "POLICY", "policy", docs, warnings);
  collect(
    pick(b, ["records", "transactions", "transaction_records", "orders", "order_records", "transaction_history", "crm", "account_records"]),
    "RECORD",
    "transaction",
    docs,
    warnings,
  );
  collect(pick(b, ["exception_register", "register", "exceptions", "exception_records", "register_entries"]), "REGISTER", "register", docs, warnings);

  // Customer message may come separately
  const msgRaw = pick(b, ["message", "customer_message", "request", "customer_request", "inbound_message", "email", "ticket"]);
  if (msgRaw !== undefined && msgRaw !== null) {
    if (Array.isArray(msgRaw)) collect(msgRaw, "MSG", "message", docs, warnings);
    else {
      const d = docFrom(msgRaw, "MSG", "message", warnings);
      if (d) docs.push(d);
    }
  }

  // Register status flag at the envelope level, e.g. "register_status": "unavailable"
  const regStatus = str(pick(b, ["register_status", "exception_register_status", "register_available"]));
  if (regStatus !== null && !docs.some((d) => d.kind === "register")) {
    const unavailable = /^(false|unavailable|down|offline|error|timeout)$/i.test(regStatus.trim());
    docs.push({
      id: "REGISTER-STATUS",
      kind: "register",
      text: unavailable ? "Exception register status: unavailable" : `Exception register status: ${regStatus}`,
      fields: {},
      syntheticId: true,
    });
  }

  const question = str(pick(b, ["question", "query", "task", "prompt", "instruction"]));

  // de-duplicate ids (keep the first occurrence, rename later ones)
  const seen = new Map<string, number>();
  for (const d of docs) {
    const n = seen.get(d.id) ?? 0;
    if (n > 0) {
      warnings.push(`duplicate document id ${d.id}`);
      d.id = `${d.id}#${n + 1}`;
      d.syntheticId = true;
    }
    seen.set(d.id.split("#")[0]!, n + 1);
  }

  // Message: explicit message docs; prefer the last one (latest)
  const msgs = docs.filter((d) => d.kind === "message");
  let message: Doc | null = msgs.length ? msgs[msgs.length - 1]! : null;
  if (msgs.length > 1) {
    // join multi-message threads into one claims source
    message = { ...message!, text: msgs.map((m) => m.text).join("\n") };
  }
  if (!message) {
    // nothing looked like a message: an unclassified document that asks for something is the request
    const asks = docs.filter((d) => d.kind === "other" && /refund|return|cancel|exchange|replace|repair|warranty/i.test(d.text)).at(-1);
    if (asks) {
      asks.kind = "message";
      message = asks;
    }
  }
  if (!message && question && /\b(i|my|me|please)\b/i.test(question)) {
    message = { id: "QUESTION", kind: "message", text: question, fields: {}, syntheticId: true };
  }

  // As-of date
  const year = guessYear(docs.map((d) => d.text));
  let asOfDay: number | null = null;
  const asOfRaw = str(pick(b, ["as_of", "asof", "as_of_date", "current_date", "today", "evaluation_date", "reference_date", "now", "date", "request_date", "timestamp"]));
  if (asOfRaw) {
    const hits = findDates(asOfRaw, year);
    if (hits.length) asOfDay = hits[0]!.day;
    else if (/^\d{1,4}$/.test(asOfRaw.trim())) asOfDay = +asOfRaw.trim();
  }

  if (docs.length === 0) warnings.push("no documents supplied");
  return { case_id: caseId, docs, message, asOfDay, question, inputWarnings: warnings };
}
