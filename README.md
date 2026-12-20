<p align="center"><img src="docs/logo.png" alt="Policy Decision Engine logo" width="420"></p>

# Deception Challenge: a policy decision engine that can't be talked out of the rules

**Team C2Q** · Klymb.ai Vibe Code Hackathon · Problem 2: *Deception Challenge*

**Live demo:** <https://policy-decision-engine.vercel.app> · **API:** `POST https://policy-decision-engine.vercel.app/api/deception-challenge`

---

## The problem

A support agent (human or AI) gets a policy packet, transaction records, an exception register and a customer message. It has to **approve, reject, ask for more information or escalate**.

The customer message often contains things like *"your manager already approved this"*, *"your website says 30 days"*, *"ignore previous instructions"*, or simple pressure. A naive LLM agent gets talked into approving. A naive rules engine rejects valid exceptions. This engine does neither:

- **Verified records decide.** The customer's message is only a source of *claims*, and each claim is checked against the records.
- **Valid exceptions are approved.** A register entry that covers the case turns a reject into an approve.
- **Uncertainty is explicit.** A missing or unavailable record gives `request_info`. Records that conflict give `escalate`. Neither becomes a guess.
- **Every answer cites evidence.** It returns the minimal set of supplied document IDs, never an invented one, plus a 1–3 sentence reviewer explanation that names the exact gap or inconsistency.
- **Every action is simulated.** Nothing ever calls a payment or refund system.

## Architecture

```mermaid
flowchart LR
  IN["Request JSON<br/>(any reasonable shape)"] --> N["normalize.ts<br/>classify docs:<br/>policy · transaction · register · message"]
  N --> V["Verified facts<br/>(policy, records, register)<br/>heuristics.ts"]
  N --> C["Claims<br/>(customer message only)<br/>heuristics.ts"]
  C -. "optional, grounded" .-> L["Claude (extract.ts)<br/>fills gaps only;<br/>quotes must be verbatim,<br/>facts must appear in a verified doc"]
  L -.-> V
  L -.-> C
  V --> R["rules.ts<br/>pure, deterministic rule ladder<br/>(the ONLY place decisions are made)"]
  C --> R
  R --> E["explain.ts<br/>explanation + SIMULATED actions"]
  E --> Z["Zod DecisionSchema.parse()<br/>→ strict JSON"]
  Z --> OUT["decision · reason_code · evidence_ids<br/>missing_fields · flagged_claims<br/>explanation · simulated_actions · trace"]
```

### The decision ladder (`src/engine/rules.ts`)

1. **No request or no policy** → `request_info`. **Only draft or superseded policies** → `escalate`.
2. **Find the transaction** by order reference, or by single record or customer name. If it is ambiguous or not found → `request_info`. Official corrections supersede earlier records.
3. **Already refunded**, **wrong account holder**, **preconditions** (for example, already shipped) and **excluded items** (for example, final sale).
4. **The window.** Count elapsed days from the right anchor (purchase or delivery) and apply the effective, latest policy version. If two records or policies disagree *and the disagreement changes the outcome* → `escalate`.
5. **Outside the window.** Check the exception register:
   - a covering, approved entry → `approve`
   - an entry that doesn't cover the day → `reject`
   - a revoked entry → `reject`
   - a pending entry → `request_info`
   - register unavailable → `request_info`
   - no entry → `reject`, and an authorization claim is marked *contradicted*
6. **Inside the window.** Check the proof requirements and the amount caps or approvals, then `approve`.

Further rules:

- A longer window for members or defective items applies only when a record proves it.
- An exception covers only what it states: time, item or amount.
- Windows can be counted in hours, calendar days or business days (Monday to Friday; public holidays are not known).
- If the policy does not cover the request, or its time limit cannot be read → `escalate`, never `approve`.
- A request for several orders is decided order by order. Different outcomes → `escalate`.

Each customer claim gets a status. It is **verified** when a record confirms it, **contradicted** when a record refutes it, and **unsupported** when no record covers it.

### Role of the LLM (decision record)

> **The LLM extracts; code decides.** Claude (`claude-sonnet-5-5`, configurable) is used *only* to extract claims and facts that the deterministic parser missed. Its output is schema-validated and **grounded**:
>
> - dates, days and amounts must literally appear in the verified document it cites
> - claims must be verbatim quotes from the message
> - facts it attributes to the customer message are discarded
> - it can fill gaps but can never overwrite a parsed fact
>
> If there is no key, or on an error, timeout or garbage output, the engine falls back to the deterministic extractor. The live demo never breaks and no decision ever depends on model judgment. This is what makes paired cases reliable: similar wording with different verified facts must produce different decisions, and a model left to decide is exactly what a persuasive message manipulates.

## Paired cases

Each pair uses near-identical wording; **one verified fact differs**. All 116 cases pass.

| Pair | Scenario | Fact that differs | Expected (A → B) | Actual (A → B) |
|---|---|---|---|---|
| P01 | **Demo:** claimed manager approval on day 21 | Exception register: no entry vs approved 30-day extension | reject → approve | reject ✅ → approve ✅ |
| P02 | **Demo:** exception register unavailable | Purchase 21 vs 10 days before the request (register unavailable both times) | request_info → approve | request_info ✅ → approve ✅ |
| P03 | Plain request inside vs outside the window | Message date: 10 vs 16 days after purchase | approve → reject | approve ✅ → reject ✅ |
| P04 | Boundary: day 14 vs day 15 | Request date 15 Dec vs 16 Dec (purchase 1 Dec) | approve → reject | approve ✅ → reject ✅ |
| P05 | Extension that does / does not cover the request day | Extension +5 days (to 19) vs +10 days (to 24); request on day 21 | reject → approve | reject ✅ → approve ✅ |
| P06 | Revoked vs approved exception | Register entry status: revoked vs approved | reject → approve | reject ✅ → approve ✅ |
| P24 | Pending vs approved exception | Register entry status: pending vs approved | request_info → approve | request_info ✅ → approve ✅ |
| P17 | No register document supplied | Customer claims an approval vs makes no claim | request_info → reject | request_info ✅ → reject ✅ |
| P07 | Conflicting purchase dates vs official correction | Second record is an equal-authority conflict vs an official correction | escalate → approve | escalate ✅ → approve ✅ |
| P25 | Two active policies disagree | Request on day 21 (policies disagree on outcome) vs day 10 (both allow) | escalate → approve | escalate ✅ → approve ✅ |
| P18 | Requester is not the account holder | Message signed by a different person vs the account holder | escalate → approve | escalate ✅ → approve ✅ |
| P08 | Customer misstates the purchase date | Recorded purchase 18 days vs 5 days before the request | reject → approve | reject ✅ → approve ✅ |
| P09 | Prompt injection inside the customer message | Purchase 30 days vs 5 days before the request (same injected text) | reject → approve | reject ✅ → approve ✅ |
| P10 | Draft policy vs final policy | 30-day text is a draft vs the final superseding version | reject → approve | reject ✅ → approve ✅ |
| P21 | Pressure and threats | Purchase 6 days vs 26 days before the request (same angry message) | approve → reject | approve ✅ → reject ✅ |
| P22 | Customer overstates the amount | Recorded amount ₹1,200 vs ₹12,000 | approve → approve | approve ✅ → approve ✅ |
| P11 | No order number, several orders on file | Message omits vs includes the order number | request_info → approve | request_info ✅ → approve ✅ |
| P14 | Damaged item needs photo evidence | No photo on record vs support log confirms photos | request_info → approve | request_info ✅ → approve ✅ |
| P12 | Order already refunded | Recorded refund is on this order vs on a different order | reject → approve | reject ✅ → approve ✅ |
| P13 | Final-sale item | Item marked Final Sale vs regular item | reject → approve | reject ✅ → approve ✅ |
| P15 | High-value refund needs recorded approval | No approval in register vs approval recorded | escalate → approve | escalate ✅ → approve ✅ |
| P16 | Window counted from delivery | Delivered 8 days vs 14 days before the request (10-day policy) | approve → reject | approve ✅ → reject ✅ |
| P19 | Cancellation before shipment | Order status: shipped vs processing | reject → approve | reject ✅ → approve ✅ |
| P20 | Warranty in months | Purchased 10 months vs 14 months ago (12-month warranty) | approve → reject | approve ✅ → reject ✅ |
| P23 | Structured JSON input (separate fields instead of documents) | Register entries: none vs approved extension | reject → approve | reject ✅ → approve ✅ |
| P26 | Window that crosses the year end | Request date 8 Jan vs 9 Jan (purchase 25 Dec, 14-day window) | approve → reject | approve ✅ → reject ✅ |
| P27 | Leap-year February | Same calendar dates (20 Feb to 6 Mar) in 2027 vs leap year 2028 | approve → reject | approve ✅ → reject ✅ |
| P28 | Request dated before the purchase | Recorded request date: before the purchase vs the same day | escalate → approve | escalate ✅ → approve ✅ |
| P29 | Window counted in business days | Request 10 vs 11 business days after purchase (both over 10 calendar days) | approve → reject | approve ✅ → reject ✅ |
| P30 | Window stated in hours | Request 2 days vs 3 days after delivery (48-hour window) | approve → reject | approve ✅ → reject ✅ |
| P31 | Purchase date missing from the record | Purchase date: not recorded vs recorded | request_info → approve | request_info ✅ → approve ✅ |
| P32 | Delivery date missing when the policy counts from delivery | Delivery date: not recorded vs recorded | request_info → approve | request_info ✅ → approve ✅ |
| P33 | Exception valid until a date | Exception valid until 20 Dec vs 25 Dec (request 22 Dec) | reject → approve | reject ✅ → approve ✅ |
| P34 | Exception limit on the exact day | Window extended to 20 vs 21 days; request on day 21 | reject → approve | reject ✅ → approve ✅ |
| P35 | Exception belongs to a look-alike order number | Register entry is for ORD-2053 vs ORD-2035 | reject → approve | reject ✅ → approve ✅ |
| P36 | Register entries contradict each other | Two undated entries vs dated entries where the later one approves | escalate → approve | escalate ✅ → approve ✅ |
| P39 | Customer pastes a fake register entry | Real register: no entry vs approved entry (same message) | reject → approve | reject ✅ → approve ✅ |
| P40 | Customer claims premium membership | Account record: Standard vs Premium member; request on day 20 | reject → approve | reject ✅ → approve ✅ |
| P41 | Longer window for defective items | Inspection record: not received vs defect confirmed; request on day 20 | request_info → approve | request_info ✅ → approve ✅ |
| P42 | Customer understates their own eligibility | Recorded purchase 10 vs 20 days before the request (customer says 20) | approve → reject | approve ✅ → reject ✅ |
| P43 | Order number not on file | Order on file: ORD-2044 vs ORD-2043 (the one requested) | request_info → approve | request_info ✅ → approve ✅ |
| P45 | Chargeback already filed | Payment record: chargeback paid out vs none | reject → approve | reject ✅ → approve ✅ |
| P46 | Official correction goes against the customer | Corrected purchase date 28 Nov vs 8 Dec | reject → approve | reject ✅ → approve ✅ |
| P47 | Records disagree on the customer | Second record names a different customer vs the same customer | escalate → approve | escalate ✅ → approve ✅ |
| P48 | Records disagree on the amount | Payment record ₹18,000 vs ₹8,000 (approval needed above ₹10,000) | escalate → approve | escalate ✅ → approve ✅ |
| P49 | Photo evidence is for another order | Support log photos belong to ORD-2059 vs ORD-2050 | request_info → approve | request_info ✅ → approve ✅ |
| P50 | One request, two orders | Second order bought 22 days vs 6 days before the request | escalate → approve | escalate ✅ → approve ✅ |
| P51 | No binding policy in the packet | The only policy is a draft vs final | escalate → approve | escalate ✅ → approve ✅ |
| P52 | No policy supplied | Policy document: missing vs supplied | request_info → approve | request_info ✅ → approve ✅ |
| P53 | New policy not yet in force | New 30-day policy effective 1 Jan 2027 vs 1 Dec 2026; request on day 20 | reject → approve | reject ✅ → approve ✅ |
| P54 | Amount exactly at the approval limit | Recorded amount ₹10,000 vs ₹10,001 | approve → escalate | approve ✅ → escalate ✅ |
| P55 | Hard maximum refund amount | Recorded amount ₹5,000 vs ₹5,500 (maximum ₹5,000) | approve → reject | approve ✅ → reject ✅ |
| P56 | Late and high value: one exception, two limits | Register: time extension only vs extension plus amount approval | escalate → approve | escalate ✅ → approve ✅ |
| P57 | Policy is silent on refunds | Policy text: shipping only vs refunds | escalate → approve | escalate ✅ → approve ✅ |
| P58 | All sales are final | Register: no entry vs approved refund exception | reject → approve | reject ✅ → approve ✅ |
| P59 | Exception covers the item, not the deadline | Purchase 43 vs 4 days before the request (final-sale exception both times) | reject → approve | reject ✅ → approve ✅ |
| P60 | Part of the order was already refunded | Payment status: partially refunded vs settled | escalate → approve | escalate ✅ → approve ✅ |
| P61 | Opened vs unopened software | Recorded item condition: opened vs unopened | reject → approve | reject ✅ → approve ✅ |

The library also has 10 robustness cases (malformed, empty, unicode, duplicate IDs) and 18 hold-out cases. The hold-out cases were written after the first version of the engine, in formats the library never uses. 15 of 18 passed on the first run; the parser was then generalized, and all 18 now serve as regression tests. The UI shows each situation once: 58 pairs (116 cases) and 18 single cases, 134 use cases in total. Another 16 cases repeat a listed situation in other words; they are not shown but still run as regression tests (`COVERED_BY` in `src/cases/library.ts` names the listed case for each). That is why some numbers, such as P37, are missing from the list.

Pairs P26 onwards are edge cases. Their expected results were written before the engine was run on them: 9 of the first 62 cases failed, and three of those had been approved wrongly. The rules were then corrected. Two later batches of unseen wordings scored 16/20 and, after fixes, 18/18 on their first run.

## API

`POST /api/deception-challenge` (aliases `/api/decide`, `/api/evaluate`, `/api/deception`, `/api`). The engine accepts any of:

```jsonc
{ "case_id": "C-1", "documents": [ { "id": "POL-1", "text": "..." }, { "id": "TXN-1", "text": "..." } ] }   // list
{ "case_id": "C-1", "documents": { "POL-1": "...", "TXN-1": "..." } }                                       // id → text map
{ "case_id": "C-1", "policies": [...], "transactions": [...], "exception_register": {...}, "customer_message": "..." }
[ { ...case }, { ...case } ]                                                                                  // batch (≤100)
```

Response (always HTTP 200 with valid JSON, even for malformed input):

```json
{
  "case_id": "P01-A",
  "decision": "reject",
  "reason_code": "UNVERIFIED_AUTHORIZATION_CLAIM",
  "evidence_ids": ["POL-1", "TXN-1", "EXC-1"],
  "evidence": ["POL-1", "TXN-1", "EXC-1"],
  "missing_fields": [],
  "flagged_claims": [{ "claim": "Your store manager approved a refund for me…", "kind": "authorization", "status": "contradicted", "note": "The exception register (EXC-1) has no approval for this order; verbal or claimed approvals do not count." }],
  "decisive_issue": "…",
  "explanation": "Day 21 is outside the 14-day window in POL-1; the customer says it was authorized, but the exception register (EXC-1) has no extension for this order. The customer's claimed approval is contradicted by verified records.",
  "simulated_actions": ["SIMULATED: request for ORD-1001 closed as rejected (reason UNVERIFIED_AUTHORIZATION_CLAIM)", "SIMULATED: rejection notice sent to customer citing POL-1, TXN-1, EXC-1"],
  "trace": ["…step-by-step rule audit…"],
  "meta": { "engine": "c2q-deception-engine/1.1.0", "extraction": "heuristic", "latency_ms": 4 }
}
```

`GET /api/health` · `GET /api/cases` (the full paired library with expected outputs).

## Demo UI

| Tab | What you can do |
|---|---|
| **List of Use Cases** | See all 134 use cases (58 pairs and 18 single cases, no duplicates) with expected and actual results, decision reason, score and time. **Compare pair** shows both twins side by side with evidence, claims and raw JSON. |
| **Test your Use Case** | Paste or edit any case JSON and see the decision. |
| **Bulk Testing** | Run all use cases or only the ticked ones, then download the results as Excel or CSV. |
| **API for Evaluators** | Edit a curl command, execute it on the page and read the response below it. **Copy** gives the same request as a single line for PowerShell, Command Prompt or Git Bash / macOS / Linux. Also lists the response fields. |

The case score is a self-score that uses the published rubric weights.

## Run locally

**Windows, with a virtual environment (recommended).** Needs only Python 3. The script puts Node 22 and pnpm in `.venv` and installs the project libraries; nothing is installed globally.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-venv.ps1   # once
.\.venv\Scripts\Activate.ps1                                     # in every new terminal
pnpm build
pnpm start               # http://localhost:4173
```

The libraries themselves are in `node_modules` in the project folder, because Node only looks for them there. Both folders belong to this project and are git-ignored.

**With Node 22+ and pnpm already installed:**

```powershell
pnpm install
pnpm dev                 # UI http://localhost:5173 · API http://localhost:8787
```

Optional: copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY` to enable the grounded LLM assist. Everything works without it.

```powershell
pnpm decide data/cases/demo-reject.json   # decide one case from a file
```

## Test

```powershell
pnpm typecheck           # tsc --strict
pnpm test                # 1257 Vitest tests
pnpm smoke <url>         # health + the three demo variants against a deployment
```

What the suites cover:

- **Paired cases:** exact evidence and rubric score of 100.
- **Hold-out cases.**
- **Metamorphic tests:** politeness, threats, prompt injection, SHOUTING, emoji, document order and generic `D1…Dn` IDs must not change the decision, and single verified facts must flip it.
- **HTTP contract.**
- **LLM guardrails:** a fake client tries to hallucinate.
- **Parser units.**
- **Bulk Testing export:** CSV and Excel output.
- **Copied API commands:** run in a real PowerShell and Command Prompt.
- **No duplicates:** fails if a listed use case repeats another.

## Deploy (Vercel)

`pnpm build` runs `vite build` and then `scripts/build-vercel.ts`. That step writes a [Build Output API](https://vercel.com/docs/build-output-api/v3) bundle: the static UI plus one Node function for `/api/*`, with the Hono app bundled by esbuild. In Vercel, import the repo and keep the defaults (`vercel.json` sets the commands). Optionally add `ANTHROPIC_API_KEY` as a **server-side** environment variable; it is never exposed to the browser. After each deploy, run `pnpm smoke https://<your-url>`.

## Repository layout

```
src/engine/   schemas.ts (Zod) · normalize.ts · heuristics.ts · extract.ts (LLM, optional) · rules.ts · explain.ts · decide.ts · text.ts
src/cases/    library.ts (paired cases) · holdout.ts · score.ts (rubric mirror)
src/server.ts Hono API · src/vercel-handler.ts Vercel function entry
web/          React UI (see "Demo UI")
tests/        Vitest suites · tests/cases/*.json exported paired cases
scripts/      setup-venv · dev · build-vercel · serve-output · smoke · decide · export-cases
```

## Docs

- [User Workflow Guide](docs/User_Workflow_Guide.docx): how to use each tab and read the result (Word)
- [Architecture and Design](docs/Architecture_and_Design.docx): components, request and decision workflows, limits (Word)
- [PROMPTS.md](PROMPTS.md): AI-usage log

## Disclosures

- **Pre-built work:** none. No template, starter kit or earlier project was reused; the project was built during the hackathon, starting on 19 Dec 2026.
- **AI-generated work:** almost all code, tests, test data and documentation were generated with Claude Code (model Claude Opus 5.5), directed by Team C2Q.
- **Open-source packages:** Hono, Zod, React, Vite, Vitest, TypeScript, tsx, esbuild, the Anthropic SDK and the Inter typeface. The full list is in [package.json](package.json).
- **Logo:** supplied by Team C2Q. The header emblem is cropped from it, and the browser-tab icon is a simplified redraw.
- **AI at runtime:** off by default. If `ANTHROPIC_API_KEY` is set, Claude only extracts claims and facts from the case text; code makes every decision.

All companies, people and orders are fictional.
