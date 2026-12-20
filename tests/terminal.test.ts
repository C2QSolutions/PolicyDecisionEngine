import { spawn, spawnSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCurl, parseCurl, type Terminal, TERMINALS, toTerminal } from "../web/src/curl";

const O = "http://localhost:4173";
const tricky = {
  case_id: "C-1",
  documents: [{ id: "MSG-1", text: `I'm "sure" | it cost ₹500 & 100% > 14 days! (see C:\\new\\100) ‘really’ $HOME \`x\` ^\nThanks 🙏` }],
};
const terminals = Object.keys(TERMINALS) as Terminal[];

describe("copied command", () => {
  it.each(terminals)("%s: is one line of plain ASCII and reads back as the same request", (t) => {
    const request = parseCurl(buildCurl(`${O}/api/decide`, tricky), O);
    const line = toTerminal(request, t);
    expect(line).toMatch(/^[\x20-\x7e]+$/);
    const back = parseCurl(line, O); // it can also be pasted back into the page
    expect(back).toMatchObject({ url: request.url, method: "POST", headers: request.headers });
    expect(JSON.parse(back.body!)).toEqual(tricky);
  });

  it.each(terminals)("%s: GET without a body, and invalid JSON, stay one line", (t) => {
    expect(parseCurl(toTerminal(parseCurl("curl /api/health", O), t), O)).toMatchObject({ method: "GET", body: undefined });
    const line = toTerminal(parseCurl(`curl /api/decide -d '{\n  broken'`, O), t);
    expect(line).not.toContain("\n");
    expect(parseCurl(line, O).body).toBe("{ broken");
  });
});

/** Runs each command in the real shell against a server that records the body it receives. */
describe("copied command in a real terminal", () => {
  let server: Server;
  let origin = "";
  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ method: req.method, type: req.headers["content-type"], hex: Buffer.concat(chunks).toString("hex") }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => new Promise<void>((r) => void server.close(() => r())));

  const shells: Array<[string, Terminal, string, (line: string) => string[]]> =
    process.platform === "win32"
      ? [
          ["Windows PowerShell 5.1", "powershell", "powershell.exe", (l) => ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(`$ProgressPreference='SilentlyContinue'; ${l}`, "utf16le").toString("base64")]],
          ["Command Prompt", "cmd", "cmd.exe", (l) => ["/d", "/s", "/c", `"${l}"`]],
        ]
      : [["sh", "posix", "sh", (l) => ["-c", l]]];

  it.each(shells)("%s sends the request unchanged", async (_name, terminal, exe, args) => {
    if (terminal !== "powershell" && spawnSync("curl", ["--version"]).error) return; // no curl on this machine
    const line = toTerminal(parseCurl(buildCurl(`${origin}/api/decide`, tricky), origin), terminal);
    const out = await new Promise<string>((resolve, reject) => {
      const p = spawn(exe, args(line), { windowsVerbatimArguments: terminal === "cmd" });
      let text = "";
      p.stdout.on("data", (d: Buffer) => (text += d.toString()));
      p.stderr.on("data", (d: Buffer) => (text += d.toString()));
      p.on("error", reject);
      p.on("close", () => resolve(text));
    });
    const got = JSON.parse(out) as { method: string; type: string; hex: string };
    expect(got).toMatchObject({ method: "POST", type: "application/json" });
    expect(JSON.parse(Buffer.from(got.hex, "hex").toString("utf8"))).toEqual(tricky);
  }, 30_000);
});
