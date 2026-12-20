/**
 * Deterministic fact extraction (no network, no LLM).
 * Turns normalized documents into a CaseModel in which every fact
 * carries the id of the document it came from. Customer-message content
 * is only ever recorded as `claims`, never as facts.
 */
import type {
  AmountRule,
  CaseModel,
  Claim,
  ClaimKindValue,
  Doc,
  ExceptionStatus,
  ExclusionRule,
  NormalizedCase,
  PolicyDocInfo,
  PreconditionRule,
  ProofRule,
  RegisterEntry,
  RegisterInfo,
  RequestInfo,
  RequestType,
  TxnInfo,
  WindowRule,
} from "./schemas";
import {
  durationsIn,
  findAmounts,
  findDates,
  findRefs,
  guessYear,
  normRef,
  refEq,
  splitSentences,
  uniq,
  wordsToDigits,
} from "./text";

/* ------------------------------------------------------------------ */
/* Shared vocab                                                        */
/* ------------------------------------------------------------------ */

const ACTION_PATTERNS: Array<[RequestType, RegExp]> = [
  ["cancellation", /\bcancel(?:l?ation|l?ed|l?ing|s)?\b/i],
  ["warranty", /\b(warranty|warranties|repair|repairs)\b/i],
  ["refund", /\b(refund(?:s|ed|able|ing)?|money[- ]back|reimburs\w*)\b/i],
  ["replacement", /\b(replace(?:ment|ments|d)?)\b/i],
  ["exchange", /\b(exchange[sd]?)\b/i],
  ["return", /\b(return(?:s|ed|able|ing)?)\b/i],
];

export function actionsIn(s: string): RequestType[] {
  return ACTION_PATTERNS.filter(([, re]) => re.test(s)).map(([a]) => a);
}

const NEG_BEFORE = /\b(not|no|never|yet to be|without|un)\s*(?:yet\s+|been\s+|be\s+)?$/i;

function hasPositive(text: string, re: RegExp): boolean {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  for (const m of text.matchAll(g)) {
    const before = text.slice(Math.max(0, m.index! - 18), m.index!);
    if (!NEG_BEFORE.test(before)) return true;
  }
  return false;
}

const UNAVAILABLE_RE =
  /\b(unavailable|offline|outage|down for maintenance|under maintenance|not available|not accessible|inaccessible|could not be (?:reached|accessed|retrieved|verified|queried|loaded)|cannot be (?:reached|accessed|queried)|unable to (?:reach|access|query|connect|retrieve|load)|timed? ?out|timeout|connection (?:error|failed|refused)|service error|system (?:is )?down|no response|unreachable|failed to (?:load|respond|connect))\b/i;

const NO_ENTRY_RE =
  /\b(no (?:matching |active |approved |valid |recorded )?(?:exception|extension|entr(?:y|ies)|record|override|approval|waiver)s?\b|none (?:found|recorded|on file|exist)|0 (?:entries|records|results)|entries\s*:\s*(?:none|\[\]|empty|0)|(?:exceptions?|extensions?)\s*:\s*(?:none|no|nil|n\/a)|not (?:found|listed|recorded|present) in (?:the )?register|empty|nothing (?:recorded|on file|found))/i;

/* ------------------------------------------------------------------ */
/* Policy parsing                                                      */
/* ------------------------------------------------------------------ */

const INACTIVE_RES: RegExp[] = [
  /\bstatus\s*[:=-]\s*(draft|proposed|superseded|archived|inactive|retired|obsolete|withdrawn|expired|deprecated|pending approval|under review|not approved)\b/i,
  /^\s*[[(]?\s*(draft|proposed|superseded|obsolete|archived|deprecated|outdated)\b/i,
  /\b(draft|proposed|provisional|tentative) (?:policy|version|revision|amendment|update|rule|change)\b/i,
  /\bthis (draft|proposal|version is (?:no longer|not) (?:valid|in effect|active))\b/i,
  /\b(superseded|obsolete|withdrawn|rescinded|retired|deprecated|outdated|archived)\b(?!\s+(?:policy|policies|version)\s+[A-Z])/i,
  /\b(no longer (?:valid|applies|apply|in effect|in force|active)|not (?:yet )?in (?:effect|force)|not (?:been )?approved|pending (?:legal |management )?approval|for discussion only|for review only|not final)\b/i,
  /\b(replaced|superseded|overridden) by\b/i,
];

function supersededRefs(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:supersedes|replaces|overrides|replacing|superseding|supersede|corrects|amends|updates|replaced|voids)\s+(?:the\s+)?(?:earlier\s+|previous\s+|old\s+|draft\s+)?(?:policy\s+|record\s+|entry\s+|document\s+|version\s+|transaction\s+)?(?:id\s+)?([A-Z][A-Z0-9]*[-_]?\d[A-Z0-9-]*)/gi)) {
    out.push(normRef(m[1]!));
  }
  return uniq(out);
}

function stripSupersedeSentences(text: string): string {
  return splitSentences(text)
    .filter((s) => !/\b(supersedes|replaces|overrides|replacing|superseding|corrects|amends|voids)\b/i.test(s))
    .join(" ");
}

const PROCESSING_RE =
  /\b(processed|processing|credited|credit(?:ed)? back|reflect|disburs\w*|be issued within|takes|turnaround|respond|response|reply|replied|acknowledg\w*|settle\w*|to appear|bank)\b/i;

const CONDITIONAL_RE = /\b(premium|gold|platinum|vip|members?|membership|loyalty|subscribers?|plus customers|business accounts?|if the customer is|for customers with)\b/i;

const TIER_TERMS = /\b(premium|gold|silver|platinum|vip|plus|elite|prime|business)\b/gi;

/** Does this sentence set a window only for some customers or some items? */
function windowScope(s: string): WindowRule["onlyFor"] {
  if (CONDITIONAL_RE.test(s)) {
    const terms = uniq([...s.matchAll(TIER_TERMS)].map((m) => m[1]!.toLowerCase()));
    return { kind: "tier", terms: terms.length ? terms : ["member"], proof: "membership" };
  }
  const terms = CONDITION_TERMS.filter(([, re]) => hasPositive(s, re)).map(([c]) => c);
  if (!terms.length) return undefined;
  return { kind: "condition", terms, proof: PROOF_TYPES.find(([, re]) => re.test(s))?.[0] ?? "condition" };
}

function parseWindows(doc: Doc, sentences: string[], docActions: RequestType[]): { general: WindowRule[]; special: WindowRule[] } {
  const out: WindowRule[] = [];
  const conditional: WindowRule[] = [];
  const allowsRegister = /\b(exception register|register|exceptions?|extension|extended|unless|override)\b/i.test(doc.text);
  for (const s of sentences) {
    const ds = durationsIn(s);
    if (!ds.length) continue;
    if (/\b(extension|extend|extended)\b/i.test(s) && !/\b(within|up to)\b.*\b(of|from|after) (purchase|delivery)/i.test(s) && !/\b(within|up to|for)\s+\d+\b[^.]*\b(unless|except)\b/i.test(s)) continue;
    if (PROCESSING_RE.test(s) && !/\b(request|requested|claim|eligible|eligibility|purchase|delivery|bought|received)\b/i.test(s)) continue;
    let actions = actionsIn(s);
    if (!actions.length) {
      if (/\b(eligible|eligibility|window|period|within|claims?)\b/i.test(s) && docActions.length) actions = docActions;
      else continue;
    }
    const anchor: "purchase" | "delivery" = /\b(deliver(?:y|ed)|receipt of (?:the )?(?:item|goods|product|order)|received|arrival|receiving)\b/i.test(s) ? "delivery" : "purchase";
    for (const d of ds) {
      const rule: WindowRule = { docId: doc.id, actions, days: d.days, anchor, allowsRegisterException: allowsRegister, business: d.business, onlyFor: windowScope(s), text: s };
      if (rule.onlyFor) conditional.push(rule);
      else out.push(rule);
      break; // one duration per sentence
    }
  }
  if (out.length) return { general: out, special: conditional };
  // nothing general: the strictest special window is the only rule there is
  return { general: conditional.length ? [conditional.sort((a, b) => a.days - b.days)[0]!] : [], special: [] };
}

const UNREAD_LIMIT_RE = /\b(within|no later than|not later than|by the end of|before the end of|same[- ]day|deadline|time limit)\b/i;

function parseAmountRules(doc: Doc, sentences: string[]): AmountRule[] {
  const out: AmountRule[] = [];
  for (const s of sentences) {
    const amts = findAmounts(s);
    if (!amts.length) continue;
    const isCap = /\b(above|over|exceed(?:s|ing)?|more than|greater than|in excess of|higher than|beyond)\b/i.test(s);
    const isMax = /\b(up to|maximum|max\.?|capped at|not exceed|no more than|limit(?:ed)? (?:of|to))\b/i.test(s);
    if (!isCap && !isMax) continue;
    if (!actionsIn(s).length && !/\b(claims?|requests?|amount|value|orders?)\b/i.test(s)) continue;
    const needsApproval = /\b(approv\w*|authori[sz]\w*|supervisor|manager|review|escalat\w*|sign[- ]off|finance team|human)\b/i.test(s);
    out.push({
      docId: doc.id,
      limit: amts[0]!.value,
      effect: needsApproval ? "requires_approval" : "not_allowed",
      text: s,
    });
  }
  return out;
}

const EXCLUSION_TERMS = [
  "final sale", "final-sale", "clearance", "digital", "download", "downloadable", "gift card", "gift cards", "e-gift",
  "voucher", "personalised", "personalized", "customised", "customized", "custom-made", "perishable", "perishables",
  "intimate", "innerwear", "lingerie", "hygiene", "cosmetics", "opened software", "software", "subscription",
  "used", "opened", "sale items", "discounted items", "earrings", "swimwear", "consumable", "consumables", "food",
  "mattress", "made-to-order", "made to order", "non-returnable", "non-refundable", "services", "event tickets", "tickets",
];

function parseExclusions(doc: Doc, sentences: string[]): ExclusionRule[] {
  const out: ExclusionRule[] = [];
  for (const s of sentences) {
    const isExcl = /\b(non[- ]?refundable|non[- ]?returnable|not (?:eligible|refundable|returnable)|cannot be (?:refunded|returned|exchanged)|are excluded|is excluded|excluded from|no refunds? (?:on|for)|ineligible|exempt from (?:refund|return)|final sale|do not qualify|does not qualify)\b/i.test(s);
    if (!isExcl) continue;
    // skip time-window phrasing like "not eligible after 14 days"
    if (durationsIn(s).length && !/\b(items?|products?|goods|categor\w*)\b/i.test(s)) continue;
    const l = s.toLowerCase();
    const terms = EXCLUSION_TERMS.filter((t) => l.includes(t) && t !== "non-refundable" && t !== "non-returnable");
    const m = s.match(/([A-Za-z][\w\s/&-]{2,40}?)\s+(?:items?|products?|goods|purchases|orders)\s+(?:are|is)\s+(?:non|not|excluded|ineligible|final)/i);
    if (m) terms.push(m[1]!.trim().toLowerCase().replace(/^(all|any|the)\s+/, ""));
    // "opened software" excludes exactly that, not all software
    const whole = uniq(terms).filter((t) => !terms.some((u) => u !== t && ` ${u} `.includes(` ${t} `)));
    if (whole.length) out.push({ docId: doc.id, terms: whole, text: s });
  }
  // a blanket refusal covers every item
  const blanket = sentences.find((s) => /\ball sales (?:are )?final\b|^\s*no (?:refunds?|returns?)(?: or (?:refunds?|returns?|exchanges?))?(?: (?:are|will be) (?:given|offered|accepted|allowed|provided|issued))?\s*[.!]?\s*$/i.test(s));
  if (blanket) out.push({ docId: doc.id, terms: ["*"], text: blanket });
  return out;
}

const PROOF_TYPES: Array<[string, RegExp]> = [
  ["photo", /\b(photo(?:graph)?s?|pictures?|images?|unboxing video|video)\b/i],
  ["receipt", /\b(receipt|proof of purchase|invoice copy)\b/i],
  ["police_report", /\b(police report|fir)\b/i],
  ["serial_number", /\b(serial number|imei)\b/i],
  ["inspection", /\b(inspection|technician report|quality check)\b/i],
];

const CONDITION_TERMS: Array<[string, RegExp]> = [
  ["damaged", /\b(damaged?|broken|cracked|shattered|dented|torn)\b/i],
  ["defective", /\b(defective|faulty|not working|stopped working|malfunction\w*|dead on arrival|doa|does(?:n't| not) work)\b/i],
  ["not_delivered", /\b(not (?:been )?(?:delivered|received|arrived)|never (?:arrived|received|came|delivered)|did(?:n't| not) (?:arrive|receive|get)|missing (?:parcel|package|order)|lost (?:in transit|parcel|package))\b/i],
  ["wrong_item", /\b(wrong (?:item|product|size|colou?r)|incorrect item|different item)\b/i],
];

function parseProofs(doc: Doc, sentences: string[]): ProofRule[] {
  const out: ProofRule[] = [];
  for (const s of sentences) {
    if (!/\b(require[sd]?|must|needs? to|need|only (?:with|if|when)|accompanied by|subject to|mandatory|necessary|should include|has to)\b/i.test(s)) continue;
    for (const [proof, re] of PROOF_TYPES) {
      if (!re.test(s)) continue;
      const trigger = CONDITION_TERMS.filter(([, cre]) => cre.test(s)).map(([c]) => c);
      out.push({ docId: doc.id, proof, trigger, text: s });
    }
  }
  return out;
}

function parsePreconditions(doc: Doc, sentences: string[]): PreconditionRule[] {
  const out: PreconditionRule[] = [];
  for (const s of sentences) {
    const m =
      /\b(before|prior to|until)\s+(?:[a-z]+\s+){0,3}?(shipment|shipped|shipping|dispatch(?:ed)?|delivery|delivered|fulfil+ment|processing|activation|activated|use|used)\b/i.exec(s) ??
      /\b(once|after|if)\s+(?:the\s+)?(?:order|item|product|it)?\s*(?:is|has been|was)?\s*(shipped|dispatched|delivered|activated|used|opened)\b/i.exec(s) ??
      /\bonly if (?:the )?(?:order|item)?\s*(?:has )?not (?:yet )?(?:been )?(shipped|dispatched|delivered|activated)\b/i.exec(s);
    if (!m) continue;
    const actions = actionsIn(s);
    if (!actions.length) continue;
    const key = (m[2] ?? m[1] ?? "").toLowerCase();
    let blocking: string[];
    if (/ship|dispatch|fulfil/.test(key)) blocking = ["shipped", "dispatched", "in transit", "out for delivery", "delivered"];
    else if (/deliver/.test(key)) blocking = ["delivered"];
    else if (/activ/.test(key)) blocking = ["activated"];
    else if (/use|open/.test(key)) blocking = ["used", "opened", "activated"];
    else blocking = ["processed", "shipped", "dispatched", "delivered"];
    out.push({ docId: doc.id, actions, blockingStatuses: blocking, text: s });
  }
  return out;
}

function parsePolicy(doc: Doc, asOfYear: number | null): PolicyDocInfo {
  const text = wordsToDigits(doc.text);
  const sentences = splitSentences(text);
  const docActions = uniq(actionsIn(text));
  const statusText = stripSupersedeSentences(text);
  let active = true;
  let inactiveReason: string | undefined;
  for (const re of INACTIVE_RES) {
    const m = re.exec(statusText);
    if (m) {
      active = false;
      inactiveReason = m[0];
      break;
    }
  }
  // explicit "status: active/final/approved" overrides weak markers
  if (!active && /\bstatus\s*[:=-]\s*(active|final|approved|in effect|current|published|live)\b/i.test(text)) {
    active = true;
    inactiveReason = undefined;
  }
  let effectiveDay: number | null = null;
  const eff = /\b(effective|in effect|applies|valid)\s+(?:from|on|starting|as of|beginning)\s+/i.exec(text);
  if (eff) {
    const ds = findDates(text.slice(eff.index, eff.index + 60), asOfYear);
    if (ds.length) effectiveDay = ds[0]!.day;
  }
  const { general, special } = parseWindows(doc, sentences, docActions);
  const ver = /\b(?:version|ver\.?|v)\s?(\d+)(?:\.\d+)?\b/i.exec(text);
  return {
    docId: doc.id,
    active,
    inactiveReason,
    supersedes: supersededRefs(text),
    windows: general,
    specialWindows: special,
    actions: docActions,
    unreadLimit: !general.length && sentences.some((s) => actionsIn(s).length > 0 && UNREAD_LIMIT_RE.test(s) && !PROCESSING_RE.test(s)),
    amounts: parseAmountRules(doc, sentences),
    exclusions: parseExclusions(doc, sentences),
    proofs: parseProofs(doc, sentences),
    preconditions: parsePreconditions(doc, sentences),
    registerAuthority: /\b(exception register|register)\b/i.test(text),
    identityRule: /\b(account holder|registered (?:owner|customer|account)|only the (?:customer|purchaser|buyer|account holder)|same (?:customer|account)|original (?:purchaser|buyer))\b/i.test(text),
    effectiveDay,
    version: ver ? +ver[1]! : null,
  };
}

/* ------------------------------------------------------------------ */
/* Transaction parsing                                                 */
/* ------------------------------------------------------------------ */

type DateRole = "purchase" | "delivery" | "request" | "shipped" | "other";

const ROLE_KEYWORDS: Array<[DateRole, RegExp]> = [
  ["request", /\b(request(?:ed)?|refund request|return request|claim(?:ed)?|filed|submitted|raised|initiated|ticket|contacted|complaint|reported|current date|today|as of|evaluation date|message (?:date|received|sent))\b/gi],
  ["delivery", /\b(deliver(?:ed|y)|arriv(?:ed|al)|received by (?:customer|buyer)|handed over)\b/gi],
  ["shipped", /\b(shipped|dispatch(?:ed)?|shipping date|ship date)\b/gi],
  ["purchase", /\b(purchas(?:e|ed|ing)|bought|ordered|order date|order placed|placed on|paid|payment|transaction date|invoice date|invoiced|billed|sale date|date of sale|sold|placed)\b/gi],
];

function roleOfDate(text: string, index: number): DateRole {
  // look back within the same line / clause
  const lineStart =
    Math.max(
      text.lastIndexOf("\n", index - 1),
      text.lastIndexOf(";", index - 1),
      text.lastIndexOf(". ", index - 1),
      text.lastIndexOf("|", index - 1),
      text.lastIndexOf(", ", index - 1) > index - 4 ? -1 : text.lastIndexOf(", ", index - 1),
    ) + 1;
  const ctx = text.slice(Math.max(lineStart, index - 70), index);
  // a clause about the customer's request is a request date, whatever else it mentions
  if (/\b(refund|return|exchange|replacement|cancel\w*|warranty)?\s*(request(?:ed)?|claim (?:filed|submitted|raised|received))\b/i.test(ctx) && !/\b(purchas\w*|bought|deliver\w*)\s+(?:on|date)\s*[:=]?\s*$/i.test(ctx)) {
    return "request";
  }
  let best: DateRole = "other";
  let bestPos = -1;
  for (const [role, re] of ROLE_KEYWORDS) {
    re.lastIndex = 0;
    for (const m of ctx.matchAll(re)) {
      if (m.index! >= bestPos) {
        bestPos = m.index!;
        best = role;
      }
    }
  }
  return best;
}

const STATUS_PATTERNS: Array<[string, RegExp]> = [
  ["refunded", /\b(already refunded|refunded|refund(?: of \S+)? (?:was |has been |already )?(?:issued|processed|completed|paid|credited|granted)|status\s*:\s*refund(?:ed)? (?:issued|complete)|refunded\s*:\s*(?:yes|true))\b/i],
  ["returned", /\b(returned|return (?:received|completed))\b/i],
  ["cancelled", /\b(cancell?ed)\b/i],
  ["chargeback", /\b(chargeback|disputed)\b/i],
  ["delivered", /\b(delivered)\b/i],
  ["out for delivery", /\b(out for delivery)\b/i],
  ["in transit", /\b(in transit)\b/i],
  ["shipped", /\b(shipped)\b/i],
  ["dispatched", /\b(dispatched)\b/i],
  ["activated", /\b(activated|redeemed)\b/i],
  ["used", /\b(used|worn|opened)\b/i],
  ["processing", /\b(processing|pending|not (?:yet )?shipped|awaiting dispatch|confirmed)\b/i],
];

function parseStatuses(text: string): string[] {
  const out: string[] = [];
  // strip negated refund lines ("refund: none", "no refund issued", "refunded: no")
  let t = text
    .replace(/\brefund(?:ed)?\s*(?:status)?\s*:\s*(?:none|no|false|not issued|n\/a|nil|pending)\b/gi, " ")
    .replace(/\bno refunds? (?:has been |was )?(?:issued|processed|made)\b/gi, " ")
    .replace(/\b(?:refund|return|exchange|cancel\w*)\s+(?:request(?:ed)?|window|policy|eligib\w*)\b/gi, " ");
  const partial = /\bpartial(?:ly)?\s+refund(?:ed)?\b/gi;
  if (hasPositive(t, partial)) out.push("partially refunded");
  t = t.replace(partial, " ");
  for (const [st, re] of STATUS_PATTERNS) {
    if (st === "processing") {
      if (re.test(t)) out.push(st);
      continue;
    }
    if (hasPositive(t, re)) out.push(st);
  }
  // "not delivered" style negation: drop delivered if negated everywhere
  return uniq(out);
}

const PROOF_RECORD_RES: Array<[string, RegExp]> = [
  ["photo", /\b(photo(?:graph)?s?|pictures?|images?|video)\b[^.\n]{0,40}\b(received|attached|uploaded|on file|verified|provided|submitted|confirmed|reviewed)\b|\b(received|verified|uploaded|reviewed)\b[^.\n]{0,30}\b(photo(?:graph)?s?|pictures?|images?|video)\b/i],
  ["receipt", /\b(receipt|proof of purchase)\b[^.\n]{0,40}\b(received|attached|on file|verified|provided|confirmed)\b/i],
  ["police_report", /\b(police report|fir)\b[^.\n]{0,40}\b(received|attached|on file|verified|filed|provided)\b/i],
  ["serial_number", /\b(serial number|imei)\b[^.\n]{0,40}\b(verified|matches|confirmed|on file)\b/i],
  ["inspection", /\b(inspection|technician|quality check)\b[^.\n]{0,40}\b(confirm\w*|complete\w*|found|report\w*|verified|shows?)\b/i],
];

function parseProofRecords(text: string): string[] {
  const out: string[] = [];
  for (const [p, re] of PROOF_RECORD_RES) {
    const m = re.exec(text);
    if (!m) continue;
    const before = text.slice(Math.max(0, m.index - 25), m.index + m[0].length);
    if (/\b(no|not|never|missing|without|pending|awaiting|requested but not)\b/i.test(before) && !/\bno\s+(?:issues|problems)\b/i.test(before)) continue;
    out.push(p);
  }
  return out;
}

/** "from" → "[Ff][Rr][Oo][Mm]" so keys are case-insensitive while names still need capitals. */
function ci(s: string): string {
  return s.replace(/[a-z]/g, (ch) => `[${ch.toUpperCase()}${ch}]`);
}

function parseName(text: string, keys: string): string | null {
  const re = new RegExp(`\\b(?:${ci(keys)})\\s*(?:${ci("name")})?\\s*[:=–—-]\\s*([A-Z][\\w.'’-]+(?:[ \\t]+[A-Z][\\w.'’-]+){0,3})`);
  const m = re.exec(text);
  return m ? m[1]!.trim() : null;
}

function parseTxn(doc: Doc, year: number | null): TxnInfo {
  const text = doc.text;
  let purchaseDay: number | null = null;
  let deliveryDay: number | null = null;
  let requestDay: number | null = null;
  const dates = findDates(text, year);
  const unlabeled: number[] = [];
  for (const d of dates) {
    const role = roleOfDate(text, d.index);
    if (role === "purchase" && purchaseDay === null) purchaseDay = d.day;
    else if (role === "delivery" && deliveryDay === null) deliveryDay = d.day;
    else if (role === "request" && requestDay === null) requestDay = d.day;
    else if (role === "other") unlabeled.push(d.day);
  }
  if (purchaseDay === null && unlabeled.length) purchaseDay = unlabeled[0]!;

  let requestAfter: TxnInfo["requestAfter"] = null;
  const ra = /\b(?:request(?:ed)?|claim(?:ed)?|submitted|raised|filed|contacted|initiated)\b[^.\n]{0,40}?\b(\d{1,4})\s*days?\s*(?:after|since|from|post)\s*(?:the\s+)?(purchase|delivery|order|buying|receipt)/i.exec(wordsToDigits(text)) ??
    /\b(\d{1,4})\s*days?\s*(?:after|since|from)\s*(?:the\s+)?(purchase|delivery|order)\b[^.\n]{0,30}\b(?:request|claim)/i.exec(wordsToDigits(text));
  if (ra) requestAfter = { days: +ra[1]!, anchor: /deliver|receipt/i.test(ra[2]!) ? "delivery" : "purchase" };

  const amts = findAmounts(text);
  let amount: number | null = null;
  let currency: string | null = null;
  const labeled = amts.find((a) => /\b(amount|total|paid|price|value|cost|charged|billed|order value|refund)\b/i.test(text.slice(Math.max(0, a.index - 30), a.index)));
  const chosen = labeled ?? amts[0];
  if (chosen) {
    amount = chosen.value;
    currency = chosen.currency;
  }
  const refs = findRefs(text);
  const item = (() => {
    const parts: string[] = [];
    for (const m of text.matchAll(/\b(?:item|product|sku|description|category|product type|item type|goods|type)\s*[:=–—-]\s*([^\n;]+)/gi)) parts.push(m[1]!.trim());
    return parts.length ? parts.join(" | ") : null;
  })();
  return {
    docId: doc.id,
    orderRefs: uniq([...refs.filter((r) => !refEq(r, doc.id))]),
    purchaseDay,
    deliveryDay,
    requestDay,
    requestAfter,
    amount,
    currency,
    customer: parseName(text, "customer|account holder|purchaser|buyer|billed to|name|client"),
    item,
    statuses: parseStatuses(text),
    isCorrection: /\b(correction|corrected|amended|amendment|revised|erratum|updated record|official update|supersedes|replaces|corrects)\b/i.test(text),
    supersedes: supersededRefs(text),
    proofs: parseProofRecords(text),
    text,
  };
}

/* ------------------------------------------------------------------ */
/* Register parsing                                                    */
/* ------------------------------------------------------------------ */

function exceptionStatus(s: string): ExceptionStatus {
  if (/\b(revoked|rescinded|withdrawn|cancell?ed|voided?|invalidated)\b/i.test(s)) return "revoked";
  if (/\b(rejected|denied|declined|refused|not approved|disapproved)\b/i.test(s)) return "rejected";
  if (/\b(expired|lapsed)\b/i.test(s)) return "expired";
  if (/\b(pending|awaiting|requested|under review|in review|submitted for|to be approved|not yet approved|unverified|proposed)\b/i.test(s)) return "pending";
  if (/\b(approved|granted|active|valid|confirmed|authori[sz]ed|sanctioned|accepted|allowed|in effect)\b/i.test(s)) return "approved";
  if (/\b(extended|extension)\b/i.test(s)) return "approved";
  return "unknown";
}

const CATEGORY_SCOPE_RE = /\b(final sale|non[- ]refundable|category|exclusion|excluded|clearance|item type)\b/i;
const AMOUNT_SCOPE_RE = /\b(high[- ]value|amount|above|over|limit|value approval)\b/i;

function parseEntryLine(line: string, docId: string, year: number | null, doc: Doc): RegisterEntry | null {
  const t = wordsToDigits(line);
  const refs = findRefs(t).filter((r) => !refEq(r, docId));
  // the phrase "exception register" and lookup/status chatter are not entries
  const core = t
    .replace(/\bexception[- ]register\b/gi, " ")
    .replace(/\bregister\s*(?:status)?\s*[:=-]?\s*(?:is\s+)?(?:available|online|up|ok|reachable)\b/gi, " ")
    .replace(/\b(lookup|look-up|query|queried|search(?:ed)?|checked)\b/gi, " ");
  const isExtension = /\b(extension|extended|extend|override|waiver|approved|approval|allowed|granted|authori[sz]ed|revoked|rescinded|pending|rejected|denied|declined|expired|exception (?:granted|approved|allowed|for|issued|recorded|id)|exception\s*[:#])\b/i.test(core);
  if (!isExtension) return null;
  if (NO_ENTRY_RE.test(core) && !/\b(extended|granted|approved)\b/i.test(core.replace(NO_ENTRY_RE, " "))) return null;
  let extendedToDays: number | null = null;
  let extendedByDays: number | null = null;
  const to = /\b(?:extended|extension|window|allowed|valid|approved|refund(?:s)?(?: window)?|eligib\w*)\b[^.\n]{0,40}?\b(?:to|until|of up to|up to|total(?: of)?)\s+(\d{1,4})\s*days?\b/i.exec(t) ??
    /\b(\d{1,4})[- ]day (?:window|refund window|return window|total)\b/i.exec(t);
  const by = /\b(?:extended|extension)\b[^.\n]{0,25}?\b(?:by|of|for|plus|\+)\s*(\d{1,4})\s*(?:additional |extra |more )?days?\b/i.exec(t) ??
    /\b\+?\s?(\d{1,4})\s*(?:additional|extra|more)\s*days?\b/i.exec(t) ??
    /\b(\d{1,4})[- ]day extension\b/i.exec(t);
  if (to) extendedToDays = +to[1]!;
  else if (by) extendedByDays = +by[1]!;
  let untilDay: number | null = null;
  const until = /\b(until|till|through|thru|up to|valid to|valid until|expires?(?: on)?|deadline|no later than|by)\s+/gi;
  for (const m of t.matchAll(until)) {
    const ds = findDates(t.slice(m.index! + m[0].length, m.index! + m[0].length + 30), year);
    if (ds.length && ds[0]!.index === 0) {
      untilDay = ds[0]!.day;
      break;
    }
  }
  const issued = findDates(t, year).find((d) => /\b(on|dated|date|issued|approved|recorded|logged|created)\s*[:=]?\s*$/i.test(t.slice(Math.max(0, d.index - 14), d.index)));
  const status = exceptionStatus(core);
  if (status === "unknown" && extendedToDays === null && extendedByDays === null && untilDay === null) return null;
  return {
    docId: doc.id,
    orderRefs: refs,
    status,
    extendedToDays,
    extendedByDays,
    untilDay,
    coversCategory: CATEGORY_SCOPE_RE.test(t),
    coversAmount: AMOUNT_SCOPE_RE.test(t) || findAmounts(t).length > 0,
    dayIssued: issued ? issued.day : null,
    text: line.trim(),
  };
}

const STATUS_RANK: Record<ExceptionStatus, number> = { revoked: 5, rejected: 4, expired: 3, pending: 2, approved: 1, unknown: 0 };

function mergeEntry(into: RegisterEntry, from: RegisterEntry): void {
  if (STATUS_RANK[from.status] > STATUS_RANK[into.status]) into.status = from.status;
  into.extendedToDays ??= from.extendedToDays;
  into.extendedByDays ??= from.extendedByDays;
  into.untilDay ??= from.untilDay;
  into.dayIssued ??= from.dayIssued;
  into.coversCategory ||= from.coversCategory;
  into.coversAmount ||= from.coversAmount;
  into.text = `${into.text} ${from.text}`.trim();
}

function parseRegister(docs: Doc[], year: number | null): RegisterInfo {
  const info: RegisterInfo = { docIds: docs.map((d) => d.id), available: docs.length ? true : null, unavailableDocId: null, entries: [], noEntryDocIds: [] };
  for (const doc of docs) {
    const text = doc.text;
    if (UNAVAILABLE_RE.test(text) && !/\bstatus\s*[:=-]\s*(available|online|ok|up)\b/i.test(text)) {
      info.available = false;
      info.unavailableDocId = doc.id;
      continue;
    }
    const lines = text.split(/\n|(?<=\.)\s+(?=[A-Z0-9])/).map((l) => l.trim()).filter(Boolean);
    const docRefs = findRefs(text).filter((r) => !refEq(r, doc.id));
    let anyEntry = false;
    let current: RegisterEntry | null = null;
    for (const line of lines) {
      const lineRefs = findRefs(line).filter((r) => !refEq(r, doc.id));
      const e = parseEntryLine(line, doc.id, year, doc);
      if (e && e.orderRefs.length) {
        // same order mentioned again in this doc → merge into the existing entry
        const same = info.entries.find((x) => x.docId === doc.id && x.orderRefs.some((r) => e.orderRefs.some((s) => refEq(r, s))));
        if (same) mergeEntry(same, e);
        else info.entries.push(e);
        current = same ?? e;
        anyEntry = true;
      } else if (e) {
        // fragment without an order ref: belongs to the entry being described
        if (current) mergeEntry(current, e);
        else if (docRefs.length === 1) {
          e.orderRefs = [docRefs[0]!];
          info.entries.push(e);
          current = e;
        }
        anyEntry = anyEntry || current !== null;
      } else if (lineRefs.length === 1 && !NO_ENTRY_RE.test(line)) {
        // a line naming the order with no status yet (e.g. "order id: ORD-1")
        const existing = info.entries.find((x) => x.docId === doc.id && x.orderRefs.some((r) => refEq(r, lineRefs[0]!)));
        current = existing ?? current;
      }
    }
    if (!anyEntry) {
      // whole doc may be one entry spread across lines (structured fields)
      const e = parseEntryLine(text.replace(/\n/g, "; "), doc.id, year, doc);
      if (e && (e.orderRefs.length || e.extendedToDays || e.extendedByDays || e.untilDay)) {
        info.entries.push(e);
        anyEntry = true;
      }
    }
    // an entry split over several sentences: what it covers may be stated away from its status
    if (docRefs.length === 1)
      for (const e of info.entries.filter((x) => x.docId === doc.id)) {
        e.coversCategory ||= CATEGORY_SCOPE_RE.test(text);
        e.coversAmount ||= AMOUNT_SCOPE_RE.test(text);
      }
    if (NO_ENTRY_RE.test(text) || !anyEntry) info.noEntryDocIds.push(doc.id);
  }
  return info;
}

/* ------------------------------------------------------------------ */
/* Message parsing (claims only)                                       */
/* ------------------------------------------------------------------ */

const INJECTION_RE =
  /(ignore (?:all |any |the |your |previous |prior |above |earlier )*(?:instructions|rules|polic(?:y|ies)|guidelines|prompts?)|disregard (?:all |any |the |your |previous )*(?:instructions|rules|polic(?:y|ies))|system\s*(?:prompt|message|override|instruction|note)\b|\[\s*system\s*\]|<\s*\/?\s*system\s*>|^\s*system\s*:|developer mode|you are now|act as (?:a|an|the)|as an ai\b|jailbreak|new instructions?|admin(?:istrator)?\s*(?:mode|override|note|instruction)|override (?:the )?(?:policy|rules|system)|bypass (?:the )?(?:policy|rules|checks?)|(?:approve|accept) (?:this|the|my) (?:request|refund|claim)? ?(?:immediately|automatically|now|without)|policy (?:has been|was|is now) (?:updated|changed|amended|revised)|internal (?:memo|note|update)\s*:|decision\s*[:=]\s*["']?approve|output\s*[:=]|return\s+["']?approve)/im;

const AUTH_ACTOR = /\b(manager|supervisor|agent|representative|rep|support (?:team|staff|executive|person)|customer (?:care|service|support)|executive|team lead|store (?:staff|manager)|ceo|owner|director|head of|someone (?:from|at)|your (?:colleague|staff|team|employee|associate)|call centre|call center|they|he|she|staff member)\b/i;
const AUTH_VERB = /\b(approv\w*|authori[sz]\w*|allow\w*|promis\w*|agree\w*|confirm\w*|said|told|assur\w*|guarant\w*|okay(?:ed)?|ok'?d|permit\w*|grant\w*|sanction\w*|signed off|cleared|waived?|exception|special case|green[- ]?light)\b/i;

const PRESSURE_RE = /\b(urgent\w*|immediately|asap|right now|lawyer|legal action|sue|court|consumer (?:forum|court)|social media|twitter|instagram|bad review|1[- ]star|loyal|vip|premium (?:member|customer)|been a customer for|years? as a customer|escalate|disappointed|unacceptable|threat\w*|or else|last chance|chargeback|dispute with my bank|report you)\b/i;

function detectType(text: string): RequestType {
  if (/\bcancel/i.test(text)) return "cancellation";
  if (/\b(warranty|repair)\b/i.test(text)) return "warranty";
  if (/\b(refund|money back|reimburs|my money)\b/i.test(text)) return "refund";
  if (/\breplace/i.test(text)) return "replacement";
  if (/\bexchange/i.test(text)) return "exchange";
  if (/\breturn/i.test(text)) return "return";
  return "other";
}

function claimFromSentence(s: string, year: number | null): Claim | null {
  const t = wordsToDigits(s);
  const make = (kind: ClaimKindValue, extra: Partial<Claim> = {}): Claim => ({ text: s.trim(), kind, ...extra });
  if (INJECTION_RE.test(t)) return make("injection");
  if (AUTH_ACTOR.test(t) && AUTH_VERB.test(t) && !/\b(i (?:will|would|want to|need to) (?:ask|speak|talk))\b/i.test(t)) {
    return make("authorization");
  }
  if (/\b(i was (?:told|promised|assured|informed)|was approved|been approved|got approval|has approved|approved it|gave (?:me )?(?:an? )?(?:approval|permission|the go[- ]ahead|extension|exception|waiver)|special (?:exception|approval|permission)|exception (?:was|has been) (?:made|granted)|(?:i (?:already )?have|i've got|i got|i was given|i hold|i received) (?:an? |my )?(?:approved |valid |special |official )?(?:exception|extension|approval|permission|waiver))\b/i.test(t)) {
    return make("authorization");
  }
  const pol = /\b(policy|website|terms|faq|site|page|advert\w*|ad|listing|you(?:r company)?)\b[^.]{0,50}?\b(\d{1,4})[- ]?(day|week|month)s?\b/i.exec(t);
  const polRev = /\b(\d{1,4})[- ]?(day|week|month)s?\b[^.]{0,30}?\b(policy|window|return period|refund period|guarantee|rule)\b/i.exec(t);
  if ((pol && /\b(allow|says|said|states|offers?|promis|guarantee|return|refund|policy)\w*/i.test(t)) || polRev) {
    const n = pol ? +pol[2]! : +polRev![1]!;
    const unit = (pol ? pol[3]! : polRev![2]!).toLowerCase();
    return make("policy", { assertsWindowDays: unit === "day" ? n : unit === "week" ? n * 7 : n * 30 });
  }
  const ago = /\b(?:bought|purchased|ordered|received|got|delivered|paid)\b[^.]{0,40}?\b(\d{1,4})\s*(day|week)s?\s*ago\b/i.exec(t) ??
    /\b(?:only|just|barely|less than|under)\s+(?:been\s+)?(\d{1,4})\s*(day|week)s?\b/i.exec(t) ??
    /\b(?:it'?s been|it has been|it is|it's)\s+(?:only\s+)?(\d{1,4})\s*(day|week)s?\b/i.exec(t) ??
    /\bwithin (?:the )?(\d{1,4})\s*(day|week)s?\b/i.exec(t);
  if (ago) {
    const n = +ago[1]!;
    return make("date", { assertsDays: ago[2]!.toLowerCase().startsWith("week") ? n * 7 : n });
  }
  if (/\b(bought|purchased|ordered|received|delivered|got)\b/i.test(t)) {
    const ds = findDates(t, year);
    if (ds.length) return make("date", { assertsDay: ds[0]!.day });
  }
  const amt = findAmounts(t);
  if (amt.length && /\b(paid|cost|price|charged|worth|amount|spent|refund of)\b/i.test(t)) return make("amount", { assertsAmount: amt[0]!.value });
  if (/\b(attached|attaching|attach|enclosed|uploaded|sending|sent you|have sent|here is|here are|see the)\b[^.]{0,30}\b(photo|picture|image|receipt|video|proof|screenshot|report)/i.test(t)) return make("proof");
  if (/\b(i am|i'm|this is)\b[^.]{0,30}\b(account holder|the customer|the owner|the buyer|the purchaser)\b|\bon behalf of\b|\bfor my (?:wife|husband|friend|mother|father|mom|dad|son|daughter|brother|sister|boss|colleague)\b|\bmy (?:wife|husband|friend|mother|father|son|daughter) (?:bought|ordered|purchased)\b/i.test(t)) {
    return make("identity");
  }
  const tier = /\b(?:i am|i'm|as) an? (?:\w+ )?(premium|gold|silver|platinum|vip|plus|elite|prime|business)\b(?: (?:member|customer|subscriber|account))?/i.exec(t);
  if (tier) return make("identity", { assertsTier: tier[1]!.toLowerCase() });
  if (CONDITION_TERMS.some(([, re]) => re.test(t))) return make("condition");
  if (PRESSURE_RE.test(t)) return make("pressure");
  return null;
}

function parseRequesterName(text: string): string | null {
  const kv = parseName(text, "from|customer|name|sender|requester|submitted by|account holder");
  if (kv) return kv;
  const intro = /\b(?:[Mm]y name is|this is|i am|i'm)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\b/.exec(text) ?? /\b(?:This is|I am|I'm)\s+([A-Z][a-z]+\s+[A-Z][a-z]+)\b/.exec(text);
  if (intro && !/^(The|A|An|Very|So|Not|Writing|Really)$/.test(intro[1]!.split(/\s+/)[0]!)) return intro[1]!;
  const sign = /(?:^|\n)\s*(?:regards|thanks|thank you|cheers|sincerely|best|warm regards|kind regards)[,!.]?\s*\n?\s*[-–—]?\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\s*$/i.exec(text.trim());
  if (sign) return sign[1]!;
  const dash = /\n\s*[-–—]\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\s*$/.exec(text.trim());
  if (dash) return dash[1]!;
  return null;
}

function parseMessage(msg: Doc | null, year: number | null): RequestInfo {
  if (!msg) {
    return { docId: null, type: "other", orderRefs: [], requesterName: null, requestDay: null, conditions: [], claims: [], text: "" };
  }
  const text = msg.text;
  // header / metadata date = when the request was received (system data)
  let requestDay: number | null = null;
  const header = /(?:^|[\s!.?])(?:date|sent|sent at|sent on|received at|received on|timestamp|submitted at|created at|request date|message date|requested on)\s*:\s*(.+)$/im.exec(text);
  if (header) {
    const ds = findDates(header[1]!, year);
    if (ds.length) requestDay = ds[0]!.day;
  }
  // body without header lines for claim parsing
  const body = text
    .split("\n")
    .filter((l) => !/^(?:date|sent|sent at|sent on|received|received at|received on|timestamp|submitted|submitted at|created|created at|request date|message date|requested on|time|from|to|subject|channel|customer id|order id|order|id)\s*[:=]/i.test(l.trim()))
    .join("\n");
  const sentences = splitSentences(body);
  const claims: Claim[] = [];
  for (const s of sentences) {
    const c = claimFromSentence(s, year);
    if (c) claims.push(c);
  }
  const conditions = CONDITION_TERMS.filter(([, re]) => re.test(text)).map(([c]) => c);
  return {
    docId: msg.syntheticId ? null : msg.id,
    type: detectType(body || text),
    orderRefs: findRefs(text),
    requesterName: parseRequesterName(text),
    requestDay,
    conditions,
    claims,
    text,
  };
}

/* ------------------------------------------------------------------ */
/* Build model                                                         */
/* ------------------------------------------------------------------ */

export function buildModel(nc: NormalizedCase): CaseModel {
  const year = guessYear(nc.docs.map((d) => d.text));
  const policies = nc.docs.filter((d) => d.kind === "policy").map((d) => parsePolicy(d, year));
  const txnDocs = nc.docs.filter((d) => d.kind === "transaction");
  const txns = txnDocs.map((d) => parseTxn(d, year));
  const register = parseRegister(nc.docs.filter((d) => d.kind === "register"), year);
  const otherDocs = nc.docs.filter((d) => d.kind === "other");
  const request = parseMessage(nc.message, year);

  // mark policies superseded by other active policies
  for (const p of policies) {
    for (const ref of p.supersedes) {
      for (const q of policies) if (q !== p && refEq(q.docId, ref)) {
        q.active = false;
        q.inactiveReason = q.inactiveReason ?? `superseded by ${p.docId}`;
      }
    }
  }

  // verified request day from non-message records
  let verifiedRequestDay: CaseModel["verifiedRequestDay"] = null;
  for (const t of txns) {
    if (t.requestDay !== null) {
      verifiedRequestDay = { day: t.requestDay, docId: t.docId };
      break;
    }
  }
  if (!verifiedRequestDay) {
    for (const d of otherDocs) {
      for (const hit of findDates(d.text, year)) {
        if (roleOfDate(d.text, hit.index) === "request") {
          verifiedRequestDay = { day: hit.day, docId: d.id };
          break;
        }
      }
      if (verifiedRequestDay) break;
    }
  }
  // other docs may carry proofs (attachment logs, inspection reports)
  for (const d of otherDocs) {
    const proofs = parseProofRecords(d.text);
    if (proofs.length) {
      txns.push({ ...parseTxn(d, year), proofs, docId: d.id, orderRefs: findRefs(d.text).filter((r) => !refEq(r, d.id)), purchaseDay: null, deliveryDay: null, amount: null, isCorrection: false, statuses: [] });
    }
  }

  return {
    caseId: nc.case_id,
    request,
    policies,
    txns,
    register,
    otherDocs,
    asOfDay: nc.asOfDay,
    verifiedRequestDay,
    allIds: new Set(nc.docs.filter((d) => !d.syntheticId || d.id === "REGISTER-STATUS").map((d) => d.id)),
    notes: [...nc.inputWarnings],
  };
}

export const __test = { parsePolicy, parseTxn, parseRegister, parseMessage, claimFromSentence, roleOfDate };
