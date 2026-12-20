/**
 * Deterministic text helpers: dates, amounts, IDs, sentence splitting.
 *
 * Day numbers live on two scales:
 *  - calendar days (days since 1970-01-01, always > REL_LIMIT)
 *  - relative "day N" values used by some case packets (0..REL_LIMIT)
 * Elapsed time is only computed between two days of the same scale.
 */

export const REL_LIMIT = 5000;

export function sameScale(a: number, b: number): boolean {
  return a < REL_LIMIT === b < REL_LIMIT;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export function calDay(y: number, m: number, d: number): number | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (back.getUTCMonth() !== m - 1) return null; // 31 Feb etc.
  return Math.floor(t / 86400000);
}

export function dayToIso(day: number): string {
  if (day < REL_LIMIT) return `day ${day}`;
  return new Date(day * 86400000).toISOString().slice(0, 10);
}

export interface DateHit {
  day: number;
  index: number;
  end: number;
  raw: string;
  yearInferred: boolean;
}

const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

/** Find all dates in text. defaultYear fills in dates written without a year. */
export function findDates(text: string, defaultYear: number | null = null): DateHit[] {
  const hits: DateHit[] = [];
  const taken: Array<[number, number]> = [];
  const overlaps = (s: number, e: number) => taken.some(([a, b]) => s < b && e > a);
  const push = (day: number | null, index: number, raw: string, yearInferred = false) => {
    const end = index + raw.length;
    if (day === null || overlaps(index, end)) return;
    taken.push([index, end]);
    hits.push({ day, index, end, raw, yearInferred });
  };

  // ISO 2026-12-01 (optionally with time)
  for (const m of text.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ][\d:.]+Z?)?/g)) {
    push(calDay(+m[1]!, +m[2]!, +m[3]!), m.index!, m[0]);
  }
  // 01/12/2026 or 01.12.2026 (assume day-first unless impossible)
  for (const m of text.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})\b/g)) {
    let a = +m[1]!, b = +m[2]!;
    let y = +m[3]!;
    if (y < 100) y += 2000;
    let d = a, mo = b;
    if (b > 12 && a <= 12) { d = b; mo = a; }
    push(calDay(y, mo, d), m.index!, m[0]);
  }
  // 1 Dec 2026 / 1st December, 2026 / 1 Dec
  const dmy = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\.?,?(?:\\s+(\\d{4}))?\\b`, "gi");
  for (const m of text.matchAll(dmy)) {
    const mo = MONTHS[m[2]!.toLowerCase()];
    const y = m[3] ? +m[3] : defaultYear;
    if (!mo || y === null) continue;
    push(calDay(y, mo, +m[1]!), m.index!, m[0], !m[3]);
  }
  // Dec 1, 2026 / December 1st 2026 / Dec 1
  const mdy = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, "gi");
  for (const m of text.matchAll(mdy)) {
    const mo = MONTHS[m[1]!.toLowerCase()];
    const y = m[3] ? +m[3] : defaultYear;
    if (!mo || y === null) continue;
    push(calDay(y, mo, +m[2]!), m.index!, m[0], !m[3]);
  }
  // relative: "day 21", "day-21", "Day 0"
  for (const m of text.matchAll(/\bday[\s-]?(\d{1,4})\b/gi)) {
    push(+m[1]!, m.index!, m[0]);
  }
  return hits.sort((x, y) => x.index - y.index);
}

/** Most common explicit 4-digit year in a set of texts (for year-less dates). */
export function guessYear(texts: string[]): number | null {
  const counts = new Map<number, number>();
  for (const t of texts) {
    for (const m of t.matchAll(/\b(20\d{2})\b/g)) {
      const y = +m[1]!;
      counts.set(y, (counts.get(y) ?? 0) + 1);
    }
  }
  let best: number | null = null;
  let bestN = 0;
  for (const [y, n] of counts) if (n > bestN) { best = y; bestN = n; }
  return best;
}

export interface AmountHit {
  value: number;
  currency: string;
  index: number;
  raw: string;
}

export function findAmounts(text: string): AmountHit[] {
  const out: AmountHit[] = [];
  const pre = /(₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*([\d,]+(?:\.\d+)?)(\s*(?:k|lakh|lakhs|l)\b)?/gi;
  for (const m of text.matchAll(pre)) {
    let v = parseFloat(m[2]!.replace(/,/g, ""));
    const mult = (m[3] ?? "").trim().toLowerCase();
    if (mult === "k") v *= 1000;
    if (mult.startsWith("l")) v *= 100000;
    if (!Number.isFinite(v)) continue;
    out.push({ value: v, currency: normCurrency(m[1]!), index: m.index!, raw: m[0] });
  }
  const post = /\b([\d,]+(?:\.\d+)?)\s*(inr|rupees|usd|dollars|eur|euros)\b/gi;
  for (const m of text.matchAll(post)) {
    const v = parseFloat(m[1]!.replace(/,/g, ""));
    if (!Number.isFinite(v)) continue;
    if (out.some((o) => Math.abs(o.index - m.index!) < 3)) continue;
    out.push({ value: v, currency: normCurrency(m[2]!), index: m.index!, raw: m[0] });
  }
  return out.sort((a, b) => a.index - b.index);
}

function normCurrency(c: string): string {
  const s = c.toLowerCase();
  if (s === "₹" || s.startsWith("rs") || s === "inr" || s.startsWith("rupee")) return "INR";
  if (s === "$" || s === "usd" || s.startsWith("dollar")) return "USD";
  if (s === "€" || s.startsWith("eur")) return "EUR";
  return "GBP";
}

export function formatMoney(v: number, currency: string | null): string {
  const sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : "₹";
  return `${sym}${v.toLocaleString("en-IN")}`;
}

/** ID-like tokens: ORD-55, TXN-1001, A1B2-33, #12345, "order 778812". */
export function findRefs(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b([A-Z]{1,8}[-_]?\d[A-Z0-9-]*)\b/g)) {
    const tok = m[1]!.replace(/-+$/, "");
    if (/^(?:19|20)\d{2}$/.test(tok)) continue;
    out.add(normRef(tok));
  }
  for (const m of text.matchAll(/#\s?([A-Z0-9-]{3,})/gi)) out.add(normRef(m[1]!));
  for (const m of text.matchAll(/\border\s*(?:id|no\.?|number|ref(?:erence)?)?\s*[:#]?\s*([A-Za-z0-9][A-Za-z0-9-]{2,})/gi)) {
    const tok = m[1]!;
    if (/\d/.test(tok)) out.add(normRef(tok));
  }
  return [...out];
}

export function normRef(s: string): string {
  return s.trim().toUpperCase().replace(/^#/, "").replace(/_/g, "-");
}

/** Loose reference equality: ORD-55 == ORD55 == ord-55. */
export function refEq(a: string, b: string): boolean {
  const k = (x: string) => normRef(x).replace(/-/g, "");
  return k(a) === k(b);
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?;])\s+|\n+|\s+[•·]\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

/** Number words → number, for "fourteen days". */
const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, "twenty-one": 21, thirty: 30, "forty-five": 45,
  forty: 40, sixty: 60, ninety: 90,
};

export function wordsToDigits(text: string): string {
  return text
    .replace(/\b(?:a|one)\s+fortnight\b/gi, "14 days")
    .replace(/\b(within|for|after|in)\s+(?:a|an)\s+(?=(?:calendar\s+)?(?:day|week|month|year)\b)/gi, "$1 1 ")
    .replace(
    /\b(twenty-one|forty-five|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|sixty|ninety)\b(?=[\s-]+(?:\(\d+\)\s*)?(?:calendar\s+|business\s+|working\s+)?(?:hour|day|week|month|year)s?\b)/gi,
    (w) => String(NUM_WORDS[w.toLowerCase()] ?? w),
  );
}

export interface Duration {
  days: number;
  /** counted Monday to Friday */
  business: boolean;
  index: number;
  raw: string;
}

/** "14 days", "2 weeks", "12 months", "1 year", "48 hours" → days. Records carry dates, not times, so hours round up to whole days. */
export function durationsIn(text: string): Duration[] {
  const t = wordsToDigits(text);
  const out: Duration[] = [];
  for (const m of t.matchAll(/\b(\d{1,4})(?:\s*\(\d+\))?[\s-]*(calendar\s+|business\s+|working\s+)?(hour|day|week|month|year)s?\b/gi)) {
    const n = +m[1]!;
    const unit = m[3]!.toLowerCase();
    const days = unit === "hour" ? Math.ceil(n / 24) : unit === "day" ? n : unit === "week" ? n * 7 : unit === "month" ? n * 30 : n * 365;
    out.push({ days, business: unit === "day" && /business|working/i.test(m[2] ?? ""), index: m.index!, raw: m[0] });
  }
  return out;
}

/** Monday-to-Friday days after `from`, up to and including `to`. Public holidays are not known to the engine. */
export function businessDaysBetween(from: number, to: number): number {
  let n = 0;
  for (let d = from + 1; d <= to; d++) if (![0, 6].includes(new Date(d * 86400000).getUTCDay())) n++;
  return n;
}
