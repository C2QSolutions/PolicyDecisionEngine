import { describe, expect, it } from "vitest";
import { H_CASES } from "../src/cases/holdout";
import { decide } from "../src/engine/decide";

describe("hold-out cases (unseen styles)", () => {
  for (const h of H_CASES) {
    it(`${h.id}: ${h.note}`, async () => {
      const r = await decide({ case_id: h.id, documents: h.docs }, { llm: null });
      expect(r.decision, JSON.stringify({ reason: r.reason_code, trace: r.trace })).toBe(h.decision);
      if (h.evidence) expect([...r.evidence_ids].sort()).toEqual([...h.evidence].sort());
      if (h.claim) {
        const [kind, status] = h.claim.split(":");
        expect(r.flagged_claims.some((f) => f.kind === kind && f.status === status), JSON.stringify(r.flagged_claims)).toBe(true);
      }
    });
  }
});

describe("hold-out cases with generic D-ids", () => {
  for (const h of H_CASES) {
    it(`${h.id} (D-ids)`, async () => {
      const map = new Map(h.docs.map((d, i) => [d.id, `D${i + 1}`]));
      const docs = h.docs.map((d) => ({ id: map.get(d.id)!, text: d.text }));
      const r = await decide({ case_id: h.id, documents: docs }, { llm: null });
      expect(r.decision, JSON.stringify({ reason: r.reason_code, trace: r.trace })).toBe(h.decision);
    });
  }
});



