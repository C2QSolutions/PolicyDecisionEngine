import { describe, expect, it } from "vitest";
import { buildCurl, parseCurl } from "../web/src/curl";

const O = "http://localhost:4173";

describe("API console: reading a curl command", () => {
  it("round-trips the sample command, including apostrophes and ₹", () => {
    const body = { case_id: "C-1", documents: [{ id: "MSG-1", text: `I'm "sure" it cost ₹500\nThanks` }] };
    const r = parseCurl(buildCurl(`${O}/api/decide`, body), O);
    expect(r).toMatchObject({ url: `${O}/api/decide`, method: "POST", headers: { "content-type": "application/json" } });
    expect(JSON.parse(r.body!)).toEqual(body);
  });

  it("defaults to GET without a body and POST with one, and accepts a relative URL", () => {
    expect(parseCurl("curl -s /api/health", O)).toMatchObject({ method: "GET", url: `${O}/api/health`, body: undefined });
    expect(parseCurl(`curl /api/decide -d "{\\"case_id\\":\\"X\\"}"`, O)).toMatchObject({ method: "POST", body: '{"case_id":"X"}' });
  });

  it("accepts --json, curl.exe and Windows line continuations", () => {
    expect(parseCurl("curl.exe ^\r\n --json '{}' /api/decide", O)).toMatchObject({ method: "POST", body: "{}", headers: { "content-type": "application/json" } });
  });

  it.each([
    ["wget /api/health", /must start with curl/],
    ["curl", /no URL/],
    ["curl https://example.com/api/decide", /Only this application/],
    ["curl //example.com/api/decide", /Only this application/],
    ["curl -d '{\"a\":1} /api/decide", /not closed/],
    ["curl -d @case.json /api/decide", /from a file/],
    ["curl -o out.json /api/health", /-o is not supported/],
    ["curl -X GET -d '{}' /api/decide", /cannot have a body/],
    ["curl /api/decide extra", /Unexpected text/],
    ["curl /api/health -H", /needs a value/],
  ])("explains what is wrong with: %s", (cmd, message) => {
    expect(() => parseCurl(cmd, O)).toThrow(message);
  });
});
