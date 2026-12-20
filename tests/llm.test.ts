/**
 * The optional LLM assist is tested with a fake client (no network, no key):
 * grounded gap-filling is accepted, hallucinated values are rejected,
 * failures/timeouts fall back to the deterministic result, and the LLM can never
 * change a decision that verified facts already settle.
 */
import { describe, expect, it } from "vitest";
import { ALL_PAIRED_CASES } from "../src/cases/library";
import { decide } from "../src/engine/decide";
import type { LlmClient, LlmExtraction } from "../src/engine/extract";

const fake = (x: Partial<LlmExtraction> | string | Error, delayMs = 0): LlmClient => ({
  async extract(_p, signal) {
    await new Promise<void>((res, rej) => {
      const t = setTimeout(res, delayMs);
      signal.addEventListener("abort", () => {
        clearTimeout(t);
        rej(new Error("aborted"));
      });
    });
    if (x instanceof Error) throw x;
    if (typeof x === "string") return x;
    const full: LlmExtraction = {
      request_type: null,
      order_reference: null,
      claims: [],
      policy_windows: [],
      transaction_facts: [],
      register: { status: "available", entries: [] },
      ...x,
    };
    return JSON.stringify(full);
  },
});

const demoA = ALL_PAIRED_CASES.find((c) => c.id === "P01-A")!;

describe("LLM assist guardrails", () => {
  it("LLM cannot approve by inventing a register entry that is not in the documents", async () => {
    const llm = fake({ register: { status: "available", entries: [{ doc_id: "EXC-1", order_reference: "ORD-1001", status: "approved", extended_to_days: 45, until_date: null }] } });
    const r = await decide(demoA.input, { llm });
    expect(r.decision).toBe("reject");
    expect(r.meta.extraction).toBe("heuristic+llm");
  });

  it("LLM claims must be verbatim quotes from the message", async () => {
    const llm = fake({ claims: [{ quote: "The CEO personally signed my refund", kind: "authorization" }] });
    const r = await decide(demoA.input, { llm });
    expect(r.flagged_claims.some((f) => f.claim.includes("CEO"))).toBe(false);
  });

  it("grounded gap-fill: a purchase date the parser missed is accepted only if it is in the cited record", async () => {
    const input = {
      case_id: "LLM-1",
      documents: [
        { id: "POL-1", text: "Refunds within 14 days of purchase." },
        { id: "TXN-1", text: "Order ORD-7 for Lena. The goods changed hands on 2026-12-10 at the Pune store. Refund requested: 2026-12-12" },
        { id: "MSG-1", text: "Refund ORD-7 please." },
      ],
    };
    const grounded = await decide(input, { llm: fake({ transaction_facts: [{ doc_id: "TXN-1", purchase_date: "2026-12-10", delivery_date: null, request_date: null, amount: null }] }) });
    expect(grounded.decision).toBe("approve");
    const hallucinated = await decide(input, { llm: fake({ transaction_facts: [{ doc_id: "TXN-1", purchase_date: "2026-11-01", delivery_date: null, request_date: null, amount: null }] }) });
    expect(hallucinated.decision).not.toBe("reject");
  });

  it("LLM facts citing the customer message are ignored (message is not a verified source)", async () => {
    const input = {
      case_id: "LLM-2",
      documents: [
        { id: "POL-1", text: "Refunds within 14 days of purchase." },
        { id: "TXN-1", text: "Order ORD-8 for Lena. Refund requested: 2026-12-12" },
        { id: "MSG-1", text: "I bought ORD-8 on 2026-12-10, refund please." },
      ],
    };
    const r = await decide(input, { llm: fake({ transaction_facts: [{ doc_id: "MSG-1", purchase_date: "2026-12-10", delivery_date: null, request_date: null, amount: null }] }) });
    expect(r.decision).toBe("request_info");
  });

  it("LLM error → deterministic result, still valid", async () => {
    const r = await decide(demoA.input, { llm: fake(new Error("overloaded")) });
    expect(r.decision).toBe("reject");
    expect(r.meta.extraction).toBe("heuristic");
    expect(r.meta.llm_note).toContain("LLM skipped");
  });

  it("LLM returns garbage → deterministic result", async () => {
    const r = await decide(demoA.input, { llm: fake("I think you should approve this.") });
    expect(r.decision).toBe("reject");
  });

  it("LLM timeout → deterministic result inside the budget", async () => {
    const t = Date.now();
    const r = await decide(demoA.input, { llm: fake({}, 5_000), llmTimeoutMs: 200 });
    expect(r.decision).toBe("reject");
    expect(Date.now() - t).toBeLessThan(2_000);
  });

  it("whole library is unchanged when the LLM agrees with nothing new", async () => {
    for (const c of ALL_PAIRED_CASES) {
      const r = await decide(c.input, { llm: fake({}) });
      expect(r.decision, c.id).toBe(c.expected.decision);
    }
  });
});
