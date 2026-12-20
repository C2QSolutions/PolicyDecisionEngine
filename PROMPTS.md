# AI-usage log

Tool: **Claude Code** (desktop app), model Claude Opus 5.5. Prompts are lightly trimmed; the screenshots attached to prompt 3 are described rather than pasted. No API keys, tokens or personal contact details are recorded here.

---

## 1 · Building the engine, tests, UI and docs

- **Date:** 2026-12-19 · **Prompted by:** Balasubramanian
- **Prompt:** "<role>
You are a Principal Solution Architect, Senior Full-Stack Engineer and Quality Engineering Architect with expertise in AI-native application development, enterprise architecture, software engineering and comprehensive test automation.
Act as a hands-on architect who takes complete ownership of solution design, implementation, debugging, testing, optimization and deployment.
</role>
<objective>
Build a complete, production-ready application that aligns as closely as possible with the judges' expectations by thoroughly understanding and implementing the attached problem statement, evaluation criteria and hackathon submission guidelines.
Prioritize functional correctness, architectural quality, innovation, usability, security, performance and overall solution completeness.
</objective>
<context>
Refer to all available project materials, including:
Official problem statement and evaluation criteria.
Hackathon entry submission guidelines and attached screenshots.
CLAUDE.md for standing project instructions.
PROMPT.md for detailed functional and technical specifications.
Supporting documents, appendices, reference assets and design specifications.
Treat project-specific requirements as the source of truth for application behaviour.
</context>
<constraints>
1. Follow CLAUDE.md and PROMPT.md strictly. Do not ignore or silently override specified requirements.
2. Do not introduce assumptions that change expected business behaviour.
3. Do not leave mandatory functionality incomplete or replace required real functionality with mock implementations.
4. Maintain clean architecture, modularity, maintainability, security and coding standards.
5. Use AI/LLMs where appropriate, but keep critical business decisions deterministic, explainable and grounded in verified evidence.
6. Prevent manipulation through misleading inputs, persuasive wording or unverified claims.
7. Implement comprehensive validation, exception handling, logging and error management.
8. Do not compromise quality for development speed.
9. Never fabricate test results, coverage metrics or deployment status.
10. Do not declare completion while critical defects or mandatory requirements remain unresolved.
</constraints>
<execution_instructions>
First, inspect the existing project folder and understand all available requirements and instructions.
Present a concise implementation plan covering architecture, technology stack, key components, risks and testing strategy. Wait for my approval before coding.
Implement the solution using appropriate engineering practices and test-driven development.
Perform thorough unit, integration, functional, API, end-to-end, negative, boundary, adversarial, security, performance and regression testing.
Validate actual application behaviour against the expected results in the problem statement and supporting specifications.
Identify defects, perform root-cause analysis, implement fixes and rerun relevant tests.
Verify the complete application, including frontend, backend, database, integrations and deployment configuration.
Ensure the final production build works correctly and all mandatory submission requirements are satisfied.
</execution_instructions>
<expected_deliverables>
Deliver the following:
Fully functional application with complete source code.
Clean and maintainable project structure.
Production-ready build and deployment configuration.
Public GitHub repository and working live URL, where applicable.
Complete README and setup documentation.
PROMPTS.md documenting AI-assisted development prompts.
Comprehensive automated test suite.
Detailed testing and quality engineering report.
The final testing report must include requirement traceability, test scenarios, execution statistics (passed, failed, blocked and not executed), coverage metrics, defects and resolutions, security and performance observations, regression results, deployment readiness and known limitations.
Support test results with actual execution logs, screenshots or other available evidence.
</expected_deliverables>
<clarity_and_success_criteria>
The finished application must satisfy the specified business requirements, expected behaviours and evaluation criteria.
Think critically from both the end user's and judges' perspectives. Identify opportunities to improve the solution's quality and differentiation without deviating from the problem statement.
Make sensible technical decisions independently. Ask questions only when missing information materially affects functionality, architecture or expected outcomes.
Prioritize correctness, completeness, reliability, explainability and demonstrable quality.
The ultimate goal is to deliver a polished, thoroughly tested, production-ready and hackathon-submission-ready solution that maximizes alignment with the judges' expectations.
</clarity_and_success_criteria>"
- **AI produced (in order):**
  1. Researched the public hackathon page with a web-fetch sub-agent. Finding: Problem 2 defines no input schema or endpoint, so the engine accepts several input shapes (document list, id→text map, separate fields, batch) and exposes endpoint aliases.
  2. Zod schemas and reason codes; a lenient normalizer; a heuristic parser for policies, records, registers and messages; the deterministic rule ladder; explanation and simulated actions; and an optional Claude extractor with grounding checks.
  3. A library of 25 paired cases plus 10 robustness cases, and a scorer that mirrors the rubric weights.
  4. Further suites: hold-out cases written after the engine (in formats the library never uses), metamorphic tests, HTTP-contract tests, LLM-guardrail tests with a fake client, and parser unit tests. 527 tests in total.
  5. A React UI with paired cases side by side, a paste-JSON box and a run-all scoreboard; a Vercel Build Output bundle; smoke and report scripts; and these docs.
- **Corrected during the session (AI found these through its own tests):**
  - A refund request line was read as a purchase date, and a lookup line was read as a register entry. Fixed the parser priority.
  - Revoked statuses on a separate line were not attached to their entry. Fixed by merging register fragments.
  - Case-sensitive field names, an over-narrow "before shipment" pattern, and generic `D1…Dn` IDs being misclassified (for example, an injected message classified as policy). Fixed by scoring document classes by content.
  - When two policies disagreed, evidence depended on document order. Fixed with deterministic strictest-first ordering.
  - The AI's own file-move step corrupted `₹` characters, and the hold-out tests caught it. Fixed the encoding.
- **Rejected by design:** letting the LLM make or override decisions. Rejected because paired cases need determinism and a persuasive message could steer a model. The LLM can only fill gaps with values that literally appear in a verified document.
- **Team changes:** Pending team review of the generated code and docs before submission. Add entries below for any changes the team makes.

---

## 2 · Making the UI easier to test with

- **Date:** 2026-12-20 · **Prompted by:** Balasubramanian
- **Prompt:** "Instead of 'Paired cases' change the tab name to 'List of Use Cases' and show all the use cases in this table format in paired categories: Case ID, Use Case Scenario, Use Case JSON, Expected Results, Actual Results, Decision Reason, Case Score, Execution Time in ms. Rename 'Paste your own case' to 'Test your Use Case'. Change 'Run all & score' to 'Bulk Testing' or similar: run all or only selected use cases, show the results in the same table and allow download in Excel or CSV. Rename 'API for judges' to 'API for Evaluators'. Change the header in a nice professional way. If you have better ideas to make this application simple and user friendly, please do the changes and inform me."
- **AI produced:** The renamed tabs, the results table, Bulk Testing with checkboxes and Excel/CSV download, and a new header. Its own additions: search and filters, "Compare pair" (keeps the side-by-side view), "Edit and test this case", and tab links that survive a refresh. The engine and its rules were not changed.
- **Checked:** type check, 532 tests, and a scripted browser run of every tab and both downloads. The Excel file was opened in Excel.
- **Corrected during the session:** wrapped "View JSON" buttons, and an empty document list for the one pair that uses separate JSON fields.
- **Team changes:** Pending team review.

---

## 3 · API console and edge-case review

- **Date:** 2026-12-20 · **Prompted by:** Balasubramanian
- **Prompt:** "Inside API for Evaluators, keep a copy button inside the command field; after clicking it should say successfully copied with a tick mark. Keep an execute button nearby, allow evaluators to edit the command, execute it and get the response on the same page below the command field. In List of Use Cases, if we missed any corner or edge cases or any other use cases, please include them, because I don't want to miss any use case to test for this engine before moving it to production, and quality should be top notch."
- **AI produced:** An editable curl console with copy and execute, limited to this application's API. 36 new pairs (P26 to P61), and the 28 existing single cases added to the list: 150 use cases in total.
- **What the review found:** Expected results for the first 31 new pairs were written before running them. 9 of 62 cases failed, and three were wrong approvals: a 48-hour window that was not read, two records with conflicting amounts, and a time-only exception used to clear an amount limit. Existing tests run on the new cases also showed that, with generic document IDs, a fake register entry pasted by the customer was trusted as the real register.
- **Corrected during the session:** The rules and the document classifier, not the expected results. Support was added for business days, hours, verified membership, defective-item windows, partial refunds and requests covering several orders.
- **Checked on unseen wordings:** 16/20 on the first run (no wrong approvals), then 18/18 on a new batch after fixes.
- **Team changes:** Pending team review.

---

## 4 · Duplicates, virtual environment and terminal commands

- **Date:** 2026-12-20 · **Prompted by:** Balasubramanian
- **Prompt:** "Make sure there should not be any duplicate use case in the List of Use Cases tab, and the same for other tabs wherever it's needed. Create one virtual env (venv) and keep all the required libraries in it. When I copy the command in API for Evaluators and paste it in my terminal, it goes with multiple lines and does not work, so make the changes for it to work in my local terminal as well."
- **AI produced:** A list where each situation appears once (134 use cases, down from 150), a test that fails if a listed case repeats another, `scripts/setup-venv.ps1`, and a copy button that gives a single line for the chosen terminal.
- **Duplicates found:** None were identical, but 16 cases repeated a listed situation in other words, and one half of P02 repeated P01. The 16 were taken off the list and kept as regression tests. P02 and P12 were changed so that both halves are unique.
- **Cause of the terminal problem:** The copied command was written for Git Bash. PowerShell and Command Prompt handle quotes and line breaks differently, so each now gets its own form. Both are tested by running them.
- **Corrected during the session:** P12 recorded a refund dated before the purchase.
- **Team changes:** Pending team review.

---

## 5 · Theme from the team's logo

- **Date:** 2026-12-20 · **Prompted by:** Balasubramanian
- **Prompt:** "I have created this application logo. As an expert frontend designer, change the application theme design as per the logo colouring combinations."
- **Supplied by the team:** The logo image.
- **AI produced:** A theme using colours sampled from the logo (navy, red, cyan), the emblem in the header, a simplified browser-tab icon, and the Inter font.
- **Design decision:** Red is used for buttons and the active tab, cyan for verified evidence. Approve, reject, request info and escalate keep their own colours, so a brand colour is never read as a decision.
- **Team changes:** Pending team review.

---

## 6 · Dark theme from the second logo

- **Date:** 2026-12-20 · **Prompted by:** Balasubramanian
- **Prompt:** "I am not much happy with the application design theme changes. Now I have attached another logo design, so change the application design theme as per the logo colouring combinations."
- **Supplied by the team:** A dark version of the logo.
- **AI produced:** A full dark theme on the logo's navy, with coral red for actions and soft cyan for verified evidence, and the new emblem in the header and README.
- **Rejected by the team:** The light theme from entry 7.
- **Team changes:** Pending team review.

---

## 7 · White theme with a black header, and an accessibility review

- **Date:** 2026-12-20 · **Prompted by:** Balasubramanian
- **Prompt:** "Header will be black background but remaining all will be white background, and make sure there are no accessibility complaints. As a frontend UI designer, take care of accessibility and UI visibility so it is very clear to all users."
- **AI produced:** A black header with white pages, larger text, darker text colours (7:1 contrast or better), visible outlines on inputs and buttons, and clear focus rings.
- **Accessibility gaps found and fixed:** Tabs did not respond to arrow keys, tables had no row headers, score details were only in hover tooltips, results were not announced to screen readers, and there was no skip link.
- **Checked:** axe-core on every tab and both dialogs, keyboard use, contrast, and narrow-screen reflow. No test with a real screen reader or with disabled users was done.
- **Rejected by the team:** The full dark theme from entry 8.
- **Team changes:** Pending team review.

---

## 8 · Final clean-up

- **Date:** 2026-12-20 · **Prompted by:** Balasubramanian
- **Prompt:** "Consider the current state of this application as the final version. If anything is not required for it, please remove all those unwanted items, and remove the TEST_REPORT.md file as well."
- **AI produced:** Removed `TEST_REPORT.md`, the script and data files that generated it, two debugging scripts, two unused functions and two unused commands.
- **Kept on purpose:** The automated tests, the exported paired cases and the smoke test, because they prove the final version works.
- **Team changes:** Pending team review.

---

## 9 · Word documents

- **Date:** 2026-12-20 · **Prompted by:** Balasubramanian
- **Prompt:** "Application user workflow and architecture design workflow documentation in Word docs."
- **AI produced:** `docs/User_Workflow_Guide.docx` and `docs/Architecture_and_Design.docx`, with five diagrams and five screenshots of the running application.
- **Checked:** Every page was rendered from Word and viewed, and the worked example in the user guide was run against the application.
- **Still open:** The public address must be added to the user guide after deployment.
- **Team changes:** Pending team review.

---

## 10 · Build prompt (`CLAUDE.md` and `PROMPT.md`)

- **Date:** 2026-12-20 · **Prompted by:** Balasubramanian
- **Prompt:** "If I want to build the same application, matching 100% of the design and logic with no changes, using a Claude tool, what will be the Claude instruction prompt and the E2E application design, development and testing prompt? The prompt should use all prompting and context engineering concepts in a realistic and standard way, because I want to submit it for this hackathon. It should include the virtual environment set-up and the entire use cases we currently have in this project."
- **AI produced:** `docs/build-prompt/CLAUDE.md` (project instructions) and `docs/build-prompt/PROMPT.md` (an eight-phase build prompt that contains all use cases, message wording and the stylesheet).
- **Changed by the team:** The first version had five files. The team asked for two self-contained files with no references to this project folder.
- **Checked:** All 150 cases and 76 rule checks were read back from `PROMPT.md` and gave the expected results in this engine.
- **Note:** These files were written after the application was finished, from its final code. They are not the prompts that built the application; entries 1 to 11 are.
- **Not done:** A full rebuild from these files has not been tried. Identical source code cannot be promised.
- **Team changes:** Pending team review.

---

<!-- Template for new entries
## N · <task>
- **Date:** YYYY-MM-DD · **Prompted by:** Balasubramanian | Srinivasan
- **Prompt:** "..."
- **AI produced:** ...
- **Team changed / rejected:** ...
-->
