import { describe, expect, it } from "vitest";
import { CASE_PAIRS } from "../src/cases/library";
import { scoreCase } from "../src/cases/score";
import { decide } from "../src/engine/decide";
import { toCsv, toXlsx } from "../web/src/export";
import { caseGroups, COLUMNS, exportRows, type RunResult } from "../web/src/UseCases";

const GROUPS = caseGroups({ pairs: CASE_PAIRS, singles: [] });

describe("bulk-testing export", () => {
  it("CSV quotes commas, quotes and newlines, keeps ₹ and starts with a BOM", () => {
    expect(toCsv([["a,b", 'say "hi"', "x\ny", "₹5", 3]])).toBe('\uFEFF"a,b","say ""hi""","x\ny",₹5,3\r\n');
  });

  it("CSV neutralizes text that a spreadsheet would run as a formula", () => {
    expect(toCsv([["=1+1", "@cmd", -5]])).toBe("\uFEFF'=1+1,'@cmd,-5\r\n");
  });

  it("XLSX is a zip whose sheet escapes XML, drops control characters and caps cell length", () => {
    const bytes = toXlsx([["H"], ['<a> & \u0001"b" ₹'], ["x".repeat(40_000)], [42]], [10]);
    const text = new TextDecoder().decode(bytes);
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 3, 4]);
    expect(text).toContain("&lt;a&gt; &amp; &quot;b&quot; ₹");
    expect(text).toContain("<v>42</v>");
    expect(text).toContain(`>${"x".repeat(32_767)}<`);
  });

  it("exports only executed cases, with the requested columns", async () => {
    const c = CASE_PAIRS[0]!.a;
    const decision = await decide(c.input, { llm: null });
    const r: RunResult = { decision, score: scoreCase(decision, c.expected), ok: true, ms: 7 };
    const rows = exportRows(GROUPS, { [c.id]: r });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(COLUMNS);
    const [id, , json, expected, actual, reason, score, ms] = rows[1]!;
    expect([id, expected, actual, score, ms]).toEqual(["P01-A", "Reject", "Reject", 100, 7]);
    expect(String(reason)).toContain("UNVERIFIED_AUTHORIZATION_CLAIM: ");
    expect(JSON.parse(String(json))).toEqual(c.input);
  });

  it("reports a failed request as an error row with score 0", () => {
    const rows = exportRows(GROUPS, { "P01-A": { decision: null, score: null, ok: false, ms: 3, error: "API returned HTTP 500" } });
    expect(rows[1]!.slice(4)).toEqual(["Error", "API returned HTTP 500", 0, 3]);
  });
});
