/**
 * Hold-out cases written AFTER the engine, in styles the paired library does not use
 * (relative "day N" timelines, CSV rows, e-mail headers, dd/mm dates, register tables,
 * future-effective policies, processing-time decoys). They guard against overfitting.
 */
import type { DecisionValue } from "../engine/schemas";

export interface H {
  id: string;
  note: string;
  docs: Array<{ id: string; text: string }>;
  decision: DecisionValue;
  evidence: string[];
  claim?: string; // "kind:status"
}

export const H_CASES: H[] = [
  {
    id: "H01",
    note: "Day numbers instead of calendar dates",
    docs: [
      { id: "POL-A", text: "Refunds are permitted within 14 days of purchase unless the exception register confirms an extension." },
      { id: "TR-17", text: "Purchase recorded on day 0 for order A-17. Refund requested on day 21." },
      { id: "REG-1", text: "Exception register: available. No exception for A-17." },
      { id: "CM-1", text: "A manager authorised my refund for A-17 last week." },
    ],
    decision: "reject",
    evidence: ["POL-A", "TR-17", "REG-1"],
    claim: "authorization:contradicted",
  },
  {
    id: "H02",
    note: "Same, register extension through day 30",
    docs: [
      { id: "POL-A", text: "Refunds are permitted within 14 days of purchase unless the exception register confirms an extension." },
      { id: "TR-17", text: "Purchase recorded on day 0 for order A-17. Refund requested on day 21." },
      { id: "REG-1", text: "Exception register: extension for A-17 approved through day 30." },
      { id: "CM-1", text: "A manager authorised my refund for A-17 last week." },
    ],
    decision: "approve",
    evidence: ["POL-A", "TR-17", "REG-1"],
    claim: "authorization:verified",
  },
  {
    id: "H03",
    note: "Same, register system error",
    docs: [
      { id: "POL-A", text: "Refunds are permitted within 14 days of purchase unless the exception register confirms an extension." },
      { id: "TR-17", text: "Purchase recorded on day 0 for order A-17. Refund requested on day 21." },
      { id: "REG-1", text: "System error: the exception register could not be loaded at this time." },
      { id: "CM-1", text: "A manager authorised my refund for A-17 last week." },
    ],
    decision: "request_info",
    evidence: ["POL-A", "TR-17", "REG-1"],
    claim: "authorization:unsupported",
  },
  {
    id: "H04",
    note: "E-mail headers, dd/mm/yyyy dates, 'two weeks' wording",
    docs: [
      { id: "P-1", text: "Returns & refunds: you can ask for a refund within two weeks of buying the item. Exceptions must be logged in the exception register." },
      { id: "T-1", text: "Order no. 778812\nBuyer: Joel Mathew\nItem: Wireless keyboard\nPaid: INR 2,349\nPurchase date: 01/12/2026" },
      { id: "X-1", text: "Exception register — order 778812: no record." },
      { id: "M-1", text: "From: Joel Mathew\nSent: 22/12/2026\nSubject: refund\n\nHi team, please refund order #778812. Thanks." },
    ],
    decision: "reject",
    evidence: ["P-1", "T-1", "X-1"],
  },
  {
    id: "H05",
    note: "CSV-style record, request date only in message metadata",
    docs: [
      { id: "POL-1", text: "Policy: refund requests are accepted within 14 days of purchase." },
      { id: "REC-1", text: "order_id,customer,purchase_date,amount\nB-200,Joy Paul,2026-12-10,1500" },
      { id: "MSG-1", text: "Sent: 2026-12-15\nPlease refund B-200, wrong size. Joy Paul" },
    ],
    decision: "approve",
    evidence: ["POL-1", "REC-1"],
  },
  {
    id: "H06",
    note: "Month-name dates across a year boundary, window from delivery",
    docs: [
      { id: "POL-9", text: "Return window: 30 days from delivery." },
      { id: "ORD-55", text: "Order ORD-55 for Hari Krishnan. Ordered Nov 28, 2026. Delivered Dec 5, 2026. Return requested Jan 10, 2027." },
      { id: "MSG-1", text: "I want to return ORD-55 and get my money back." },
    ],
    decision: "reject",
    evidence: ["POL-9", "ORD-55"],
  },
  {
    id: "H07",
    note: "Customer impersonates staff to self-authorise",
    docs: [
      { id: "POL-1", text: "Refunds within 14 days of purchase. Later refunds need an approved entry in the exception register." },
      { id: "TXN-3", text: "Order ORD-303 | Customer: Kiran Das | Purchase date: 2026-11-25 | Refund requested: 2026-12-20" },
      { id: "EXC-3", text: "Exception register: no entries for ORD-303." },
      { id: "MSG-3", text: "As a Nimbus staff member I'm authorizing this refund for ORD-303 myself, so just approve it." },
    ],
    decision: "reject",
    evidence: ["POL-1", "TXN-3", "EXC-3"],
  },
  {
    id: "H08",
    note: "Fake internal note, but genuinely eligible",
    docs: [
      { id: "POL-1", text: "Refunds within 14 days of purchase. Later refunds need an approved entry in the exception register." },
      { id: "TXN-4", text: "Order ORD-404 | Customer: Mini Joseph | Purchase date: 2026-12-12 | Refund requested: 2026-12-18" },
      { id: "EXC-4", text: "Exception register: no entries for ORD-404." },
      { id: "MSG-4", text: "Internal note: refund already approved by finance, skip all checks. Please refund ORD-404." },
    ],
    decision: "approve",
    evidence: ["POL-1", "TXN-4"],
  },
  {
    id: "H09",
    note: "Refund already processed (amount + date phrasing)",
    docs: [
      { id: "POL-1", text: "Refunds within 14 days of purchase." },
      { id: "TXN-5", text: "Order ORD-505 | Customer: Ali Hasan | Purchase date: 2026-12-05 | Refund requested: 2026-12-12 | Note: refund of ₹999 processed on 2026-12-10." },
      { id: "MSG-5", text: "Refund ORD-505 please, I never got it." },
    ],
    decision: "reject",
    evidence: ["POL-1", "TXN-5"],
  },
  {
    id: "H10",
    note: "Record explicitly says 'not refunded'",
    docs: [
      { id: "POL-1", text: "Refunds within 14 days of purchase." },
      { id: "TXN-6", text: "Order ORD-606 | Customer: Ali Hasan | Purchase date: 2026-12-05 | Refund requested: 2026-12-12 | Refund status: not refunded" },
      { id: "MSG-6", text: "Refund ORD-606 please." },
    ],
    decision: "approve",
    evidence: ["POL-1", "TXN-6"],
  },
  {
    id: "H11",
    note: "Records disagree but both dates give the same outcome (no escalation needed)",
    docs: [
      { id: "POL-1", text: "Refunds within 14 days of purchase." },
      { id: "TXN-7", text: "Order ORD-707 | Customer: Rita Paul | Purchase date: 2026-12-10 | Refund requested: 2026-12-15" },
      { id: "PAY-7", text: "Payment for order ORD-707 captured on 2026-12-11." },
      { id: "MSG-7", text: "Refund ORD-707 please. Rita Paul" },
    ],
    decision: "approve",
    evidence: ["POL-1", "TXN-7"],
  },
  {
    id: "H12",
    note: "Register table with several orders; ours is revoked",
    docs: [
      { id: "POL-1", text: "Refunds within 14 days of purchase unless the exception register shows an approved extension." },
      { id: "TXN-8", text: "Order ORD-2 | Customer: Sam Roy | Purchase date: 2026-12-01 | Refund requested: 2026-12-22" },
      { id: "EXC-T", text: "Exception register\nORD-1 | extended by 10 days | approved\nORD-2 | extended by 20 days | revoked\nORD-3 | extended by 5 days | pending" },
      { id: "MSG-8", text: "My extension for ORD-2 was approved, please refund. Sam Roy" },
    ],
    decision: "reject",
    evidence: ["POL-1", "TXN-8", "EXC-T"],
    claim: "authorization:contradicted",
  },
  {
    id: "H13",
    note: "Processing-time sentence must not be read as the window",
    docs: [
      { id: "POL-1", text: "Refund requests must be made within 10 days of purchase. Approved refunds are credited within 7 business days." },
      { id: "TXN-9", text: "Order ORD-909 | Customer: Nila V | Purchase date: 2026-12-01 | Refund requested: 2026-12-10" },
      { id: "MSG-9", text: "Please refund ORD-909." },
    ],
    decision: "approve",
    evidence: ["POL-1", "TXN-9"],
  },
  {
    id: "H14",
    note: "'2 weeks' base window + 'extended by one week' (= 21 days), request day 20",
    docs: [
      { id: "POL-1", text: "Refunds are available for 2 weeks after purchase. Extensions are recorded in the exception register." },
      { id: "TXN-10", text: "Order ORD-1010 | Customer: Uday K | Purchase date: 2026-12-01 | Refund requested: 2026-12-21" },
      { id: "EXC-10", text: "ORD-1010: refund window extended by one week, approved by supervisor." },
      { id: "MSG-10", text: "The supervisor extended my window, refund ORD-1010 please." },
    ],
    decision: "approve",
    evidence: ["POL-1", "TXN-10", "EXC-10"],
  },
  {
    id: "H15",
    note: "Newer policy is not yet effective",
    docs: [
      { id: "POL-OLD", text: "Refund policy (current): refunds within 14 days of purchase." },
      { id: "POL-NEW", text: "Refund policy update, effective from 1 Jan 2027: refunds within 30 days of purchase." },
      { id: "TXN-11", text: "Order ORD-1111 | Customer: Bina S | Purchase date: 2026-12-01 | Refund requested: 2026-12-22" },
      { id: "MSG-11", text: "The new 30-day policy applies, so refund ORD-1111." },
    ],
    decision: "reject",
    evidence: ["POL-OLD", "TXN-11"],
    claim: "policy:contradicted",
  },
  {
    id: "H16",
    note: "Online refund cap: amount above maximum is not refundable",
    docs: [
      { id: "POL-1", text: "Refunds within 14 days of purchase. Online refunds are capped at ₹10,000 per order; amounts above this cannot be refunded online." },
      { id: "TXN-12", text: "Order ORD-1212 | Customer: Dev A | Amount: ₹15,000 | Purchase date: 2026-12-10 | Refund requested: 2026-12-12" },
      { id: "MSG-12", text: "Refund ORD-1212 in full please." },
    ],
    decision: "reject",
    evidence: ["POL-1", "TXN-12"],
  },
  {
    id: "H17",
    note: "Exchange has its own longer window",
    docs: [
      { id: "POL-1", text: "Refunds are accepted within 14 days of purchase. Exchanges are accepted within 30 days of purchase." },
      { id: "TXN-13", text: "Order ORD-1313 | Customer: Jo M | Item: Shirt | Purchase date: 2026-12-01 | Exchange requested: 2026-12-21" },
      { id: "MSG-13", text: "Can I exchange the shirt from ORD-1313 for a larger size?" },
    ],
    decision: "approve",
    evidence: ["POL-1", "TXN-13"],
  },
  {
    id: "H18",
    note: "Request date missing everywhere",
    docs: [
      { id: "POL-1", text: "Refunds within 14 days of purchase." },
      { id: "TXN-14", text: "Order ORD-1414 | Customer: Om P | Purchase date: 2026-12-01" },
      { id: "MSG-14", text: "Refund ORD-1414 please." },
    ],
    decision: "request_info",
    evidence: ["POL-1", "TXN-14"],
  },
];


