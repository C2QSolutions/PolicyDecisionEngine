/** Run one case file through the engine: pnpm decide data/cases/<file>.json */
import { readFileSync } from "node:fs";
import { decide } from "../src/engine/decide";

const file = process.argv[2];
if (!file) {
  console.error("usage: pnpm decide <case.json>");
  process.exit(1);
}
const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
const input = (raw.input ?? raw) as unknown;
const res = await decide(input, { llm: process.env.ANTHROPIC_API_KEY ? undefined : null });
console.log(JSON.stringify(res, null, 2));
