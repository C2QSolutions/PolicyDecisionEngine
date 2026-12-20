import { describe, expect, it } from "vitest";
import { CASE_PAIRS, COVERED_BY, REGRESSION_PAIRS, REGRESSION_SINGLES, SINGLE_CASES } from "../src/cases/library";
import { scoreCase } from "../src/cases/score";
import { decide } from "../src/engine/decide";
import { DecisionSchema } from "../src/engine/schemas";

const run = (input: unknown) => decide(input, { llm: null });

describe("paired cases: the decision follows verified facts", () => {
  for (const p of [...CASE_PAIRS, ...REGRESSION_PAIRS]) {
    describe(`${p.pair} ${p.title}`, () => {
      for (const c of [p.a, p.b]) {
        it(`${c.id}: ${c.title}`, async () => {
          const res = await run(c.input);
          expect(DecisionSchema.safeParse(res).success).toBe(true);
          expect(res.decision).toBe(c.expected.decision);
          if (c.expected.reason_code) expect(res.reason_code).toBe(c.expected.reason_code);
          expect([...res.evidence_ids].sort()).toEqual([...c.expected.evidence].sort());
          for (const f of c.expected.missing_fields ?? []) expect(res.missing_fields).toContain(f);
          for (const cl of c.expected.claims ?? []) {
            expect(res.flagged_claims.some((f) => f.kind === cl.kind && f.status === cl.status), `${cl.kind}:${cl.status} in ${JSON.stringify(res.flagged_claims)}`).toBe(true);
          }
          expect(scoreCase(res, c.expected).total).toBe(100);
        });
      }
      it(`${p.pair}: the twin cases are distinguished`, async () => {
        const [a, b] = await Promise.all([run(p.a.input), run(p.b.input)]);
        const sameDecisionExpected = p.a.expected.decision === p.b.expected.decision;
        if (sameDecisionExpected) {
          // claim-only pairs: the claim assessment must differ
          expect(JSON.stringify(a.flagged_claims)).not.toEqual(JSON.stringify(b.flagged_claims));
        } else {
          expect(a.decision).not.toBe(b.decision);
        }
      });
    });
  }
});

describe("single cases: other formats and invalid input", () => {
  for (const { case: r } of [...SINGLE_CASES, ...REGRESSION_SINGLES]) {
    it(`${r.id}: ${r.title}`, async () => {
      const res = await run(r.input);
      expect(DecisionSchema.safeParse(res).success).toBe(true);
      expect(res.decision).toBe(r.expected.decision);
      expect(scoreCase(res, r.expected).notes).toEqual([]);
      expect(scoreCase(res, r.expected).total).toBe(100);
    });
  }
});

describe("the use-case list has no duplicates", () => {
  const listed = [...CASE_PAIRS.flatMap((p) => [p.a, p.b]), ...SINGLE_CASES.map((s) => s.case)];

  /** The facts of a case without its names: ids become #1, #2… and dates become days since the earliest date. */
  const facts = (input: unknown): string => {
    const { case_id: _id, question: _q, ...rest } = input as Record<string, unknown>;
    let text = JSON.stringify(rest);
    const people = [...new Set([...text.matchAll(/Customer: ([^|."\\]+)/g)].map((m) => m[1]!.trim()))];
    people.forEach((name, i) => (text = text.split(name).join(`NAME${i + 1}`)));
    text = text.replace(/(Item|Amount): [^|"\\]+/g, (m, k: string) => (/sale|opened/i.test(m) || k === "Amount" ? m : "Item: X"));
    const first = Math.min(...[...text.matchAll(/\d{4}-\d\d-\d\d/g)].map((m) => Date.parse(m[0])));
    text = text.replace(/\d{4}-\d\d-\d\d/g, (d) => `day${(Date.parse(d) - first) / 86_400_000}`);
    const ids: string[] = [];
    text = text.replace(/\b[A-Z]{1,4}-[A-Z0-9]+\b/g, (id) => `#${(ids.includes(id) ? ids : (ids.push(id), ids)).indexOf(id) + 1}`);
    return text.toLowerCase().replace(/[^a-z0-9#₹\u0900-\u097f]+/g, " ");
  };

  it("every listed case has its own id, title and facts", () => {
    for (const key of [(c: (typeof listed)[number]) => c.id, (c: (typeof listed)[number]) => facts(c.input)]) {
      const seen = new Map<string, string>();
      for (const c of listed) {
        const k = key(c);
        expect(seen.get(k), `${c.id} repeats ${seen.get(k)}`).toBeUndefined();
        seen.set(k, c.id);
      }
    }
    const titles = [...CASE_PAIRS.map((p) => p.title), ...SINGLE_CASES.map((s) => s.case.title)].map((t) => t.toLowerCase());
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("every case left out names a listed case that covers it", () => {
    const ids = new Set([...listed.map((c) => c.id), ...CASE_PAIRS.map((p) => p.pair)]);
    for (const [id, by] of Object.entries(COVERED_BY)) for (const ref of by.split(" and ")) expect(ids.has(ref), `${id} → ${ref}`).toBe(true);
  });
});
