/**
 * Writes every paired case to tests/cases/<pair>.a.json / <pair>.b.json
 * ({ title, differs, input, expected }) so the cases can be read or replayed without TypeScript:
 *   pnpm cases:export
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { CASE_PAIRS } from "../src/cases/library";

mkdirSync("tests/cases", { recursive: true });
for (const p of CASE_PAIRS) {
  for (const c of [p.a, p.b]) {
    const file = `tests/cases/${p.pair}.${c.variant}.json`;
    writeFileSync(file, `${JSON.stringify({ pair: p.pair, pair_title: p.title, differs: p.differs, title: c.title, input: c.input, expected: c.expected }, null, 2)}\n`);
  }
}
console.log(`Exported ${CASE_PAIRS.length * 2} cases to tests/cases/`);
