/**
 * Reads a curl command so the "API for Evaluators" tab can run it from the browser.
 * Supports the options an evaluator needs to call this API; anything else is reported, never ignored silently.
 */
export interface CurlRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

/** Splits like a POSIX shell: single quotes, double quotes, backslash escapes and line continuations. */
export function tokenize(command: string): string[] {
  const text = command.replace(/\r\n/g, "\n").replace(/[\\^`]\n/g, " ");
  const tokens: string[] = [];
  let token: string | null = null;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else if (quote === '"' && ch === "\\" && /["\\$`]/.test(text[i + 1] ?? "")) token += text[++i]!;
      else token += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      token ??= "";
    } else if (ch === "\\" && i + 1 < text.length) token = (token ?? "") + text[++i]!;
    else if (/\s/.test(ch)) {
      if (token !== null) tokens.push(token);
      token = null;
    } else token = (token ?? "") + ch;
  }
  if (quote) throw new Error(`A ${quote === "'" ? "single" : "double"} quote is not closed. Inside single quotes, write an apostrophe as '\\''.`);
  if (token !== null) tokens.push(token);
  return tokens;
}

/** Maps the Invoke-WebRequest options that `toTerminal` writes to curl options. */
function powershellArgs(tokens: string[]): string[] {
  const map: Record<string, string> = { "-uri": "--url", "-method": "-X", "-body": "--data-raw" };
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const key = tokens[i]!.toLowerCase();
    if (key === "-usebasicparsing") continue;
    if (key === "-contenttype") out.push("-H", `content-type: ${tokens[++i] ?? ""}`);
    else out.push(map[key] ?? tokens[i]!);
  }
  return out;
}

const IGNORED = /^(-[sSiLkgf]+|--silent|--show-error|--include|--location|--insecure|--compressed|--fail)$/;

export function parseCurl(command: string, origin: string): CurlRequest {
  const powershell = /^\(?\s*(?:Invoke-WebRequest|iwr)\b([\s\S]*?)(?:\)\.Content)?$/i.exec(command.trim());
  const [name, ...args] = powershell ? ["curl", ...powershellArgs(tokenize(powershell[1]!))] : tokenize(command.trim());
  if (!name || !/^curl(\.exe)?$/i.test(name)) throw new Error("The command must start with curl.");
  const headers: Record<string, string> = {};
  let method: string | undefined;
  let target: string | undefined;
  let body: string | undefined;

  while (args.length) {
    const arg = args.shift()!;
    const value = () => {
      const v = args.shift();
      if (v === undefined) throw new Error(`${arg} needs a value.`);
      return v;
    };
    if (arg === "-X" || arg === "--request") method = value().toUpperCase();
    else if (arg === "-H" || arg === "--header") {
      const h = value();
      const at = h.indexOf(":");
      if (at < 1) throw new Error(`Header "${h}" must look like "name: value".`);
      headers[h.slice(0, at).trim().toLowerCase()] = h.slice(at + 1).trim();
    } else if (["-d", "--data", "--data-raw", "--data-binary", "--json"].includes(arg)) {
      const v = value();
      if (v.startsWith("@") && arg !== "--data-raw") throw new Error("Reading the body from a file (@file) is not possible here. Paste the JSON instead.");
      body = body === undefined ? v : `${body}&${v}`;
      if (arg === "--json") headers["content-type"] ??= "application/json";
    } else if (arg === "--url") target = value();
    else if (IGNORED.test(arg)) continue;
    else if (arg.startsWith("-")) throw new Error(`The option ${arg} is not supported here.`);
    else if (target) throw new Error(`Unexpected text "${arg.slice(0, 40)}". Check the quotes around the JSON.`);
    else target = arg;
  }

  if (!target) throw new Error("The command has no URL.");
  let url: URL;
  try {
    url = new URL(target, origin);
  } catch {
    throw new Error(`"${target}" is not a valid URL.`);
  }
  if (url.origin !== origin) throw new Error(`Only this application's API can be called here (${origin}).`);
  method ??= body === undefined ? "GET" : "POST";
  if (body !== undefined && (method === "GET" || method === "HEAD")) throw new Error(`A ${method} request cannot have a body. Use -X POST.`);
  return { url: url.href, method, headers, body };
}

/** Builds a command that `parseCurl` and a POSIX shell both read back unchanged. */
export function buildCurl(url: string, body?: unknown): string {
  if (body === undefined) return `curl -s ${url}`;
  return `curl -s -X POST ${url} \\\n  -H "content-type: application/json" \\\n  -d '${JSON.stringify(body, null, 2).replace(/'/g, "'\\''")}'`;
}

export const TERMINALS = {
  powershell: "PowerShell",
  cmd: "Command Prompt",
  posix: "Git Bash, macOS or Linux",
} as const;
export type Terminal = keyof typeof TERMINALS;

/** JSON on one line. Characters in `risky`, and everything outside ASCII, are written as \uXXXX, which JSON reads back unchanged. */
function inlineJson(body: string, risky: RegExp): string {
  let json: string;
  try {
    json = JSON.stringify(JSON.parse(body));
  } catch {
    return body.replace(/\s*\n\s*/g, " "); // not JSON: send it as typed, to test invalid input
  }
  const unicode = (ch: string) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
  return json
    .replace(/\\(["\\])/g, (_, ch: string) => unicode(ch))
    .replace(/[^\x20-\x7e]/g, unicode)
    .replace(risky, unicode);
}

/** The same request as a single line that can be pasted into the given terminal. */
export function toTerminal({ url, method, headers, body }: CurlRequest, terminal: Terminal): string {
  const extra = Object.entries(headers);
  if (terminal === "powershell") {
    // Invoke-WebRequest instead of curl: PowerShell 5.1 and 7 pass quotes to programs differently, so curl.exe breaks in one of them.
    const q = (s: string) => `'${s.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
    const type = headers["content-type"];
    const others = extra.filter(([k]) => k !== "content-type").map(([k, v]) => `${q(k)}=${q(v)}`);
    const parts = ["Invoke-WebRequest -UseBasicParsing", `-Uri ${q(url)}`];
    if (method !== "GET") parts.push(`-Method ${method}`);
    if (type) parts.push(`-ContentType ${q(type)}`);
    if (others.length) parts.push(`-Headers @{${others.join(";")}}`);
    if (body !== undefined) parts.push(`-Body ${q(inlineJson(body, /'/g))}`);
    return `(${parts.join(" ")}).Content`;
  }
  const q = terminal === "cmd" ? (s: string) => `"${s.replace(/"/g, '\\"')}"` : (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
  // cmd treats | & < > ^ % ! as commands when it thinks a quote has ended, so they are escaped in the JSON
  const risky = terminal === "cmd" ? /[|&<>^%!()]/g : /'/g;
  const parts = ["curl -s"];
  if (method !== (body === undefined ? "GET" : "POST")) parts.push(`-X ${method}`);
  parts.push(q(url));
  for (const [k, v] of extra) parts.push(`-H ${q(`${k}: ${v}`)}`);
  if (body !== undefined) parts.push(`--data-raw ${q(inlineJson(body, risky))}`);
  return parts.join(" ");
}
