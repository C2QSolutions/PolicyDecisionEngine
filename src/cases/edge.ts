/**
 * Edge and corner cases, P26 onwards. Same shape as the core library: near-identical twins,
 * one fact changed. Expected results were written before the engine was run on them.
 * All people, orders and companies are fictional.
 */
import { type CasePair, pair, POL_STD } from "./builders";

const txn = (order: string, customer: string, item: string, amount: string, bought: string, requested: string, extra = "") => ({
  id: "TXN-1",
  text: `Order ${order} | Customer: ${customer} | Item: ${item} | Amount: ${amount} | Purchase date: ${bought}${extra ? ` | ${extra}` : ""} | Refund requested: ${requested}`,
});
const msg = (text: string) => ({ id: "MSG-1", text });
const pol = (text: string, id = "POL-1") => ({ id, text });
const reg = (text: string, id = "EXC-1") => ({ id, text });
const STD = pol(POL_STD);
const NO_ENTRY = (order: string) => reg(`Exception Register (available): no entry for ${order}.`);

export const EDGE_PAIRS: CasePair[] = [
  /* ---------------- dates and time windows ---------------- */
  pair("P26", "Window that crosses the year end", "Request date 8 Jan vs 9 Jan (purchase 25 Dec, 14-day window)", "dates",
    {
      title: "Day 14, in the new year → approve",
      docs: [STD, txn("ORD-2026", "Isha Nair", "Desk lamp", "₹1,299", "2026-12-25", "2027-01-08"), NO_ENTRY("ORD-2026"), msg("Please refund ORD-2026. Isha Nair")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "Day 15, in the new year → reject",
      docs: [STD, txn("ORD-2026", "Isha Nair", "Desk lamp", "₹1,299", "2026-12-25", "2027-01-09"), NO_ENTRY("ORD-2026"), msg("Please refund ORD-2026. Isha Nair")],
      expected: { decision: "reject", reason_code: "OUTSIDE_REFUND_WINDOW", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    }),
  pair("P27", "Leap-year February", "Same calendar dates (20 Feb to 6 Mar) in 2027 vs leap year 2028", "dates",
    {
      title: "2027: 14 days → approve",
      docs: [STD, txn("ORD-2027", "Tara Menon", "Backpack", "₹2,100", "2027-02-20", "2027-03-06"), NO_ENTRY("ORD-2027"), msg("Please refund ORD-2027. Tara Menon")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "2028 has 29 Feb: 15 days → reject",
      docs: [STD, txn("ORD-2027", "Tara Menon", "Backpack", "₹2,100", "2028-02-20", "2028-03-06"), NO_ENTRY("ORD-2027"), msg("Please refund ORD-2027. Tara Menon")],
      expected: { decision: "reject", reason_code: "OUTSIDE_REFUND_WINDOW", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    }),
  pair("P28", "Request dated before the purchase", "Recorded request date: before the purchase vs the same day", "dates",
    {
      title: "Request recorded before purchase → escalate",
      docs: [STD, txn("ORD-2028", "Kabir Shah", "Keyboard", "₹3,200", "2026-12-10", "2026-12-05"), msg("Please refund ORD-2028. Kabir Shah")],
      expected: { decision: "escalate", reason_code: "RECORD_CONFLICT", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "Same-day request (day 0) → approve",
      docs: [STD, txn("ORD-2028", "Kabir Shah", "Keyboard", "₹3,200", "2026-12-10", "2026-12-10"), msg("Please refund ORD-2028. Kabir Shah")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P29", "Window counted in business days", "Request 10 vs 11 business days after purchase (both over 10 calendar days)", "dates",
    {
      title: "10 business days (14 calendar days) → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 10 business days of purchase."), txn("ORD-2029", "Nisha Paul", "Blender", "₹2,750", "2026-12-01", "2026-12-15"), msg("Please refund ORD-2029. Nisha Paul")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "11 business days → reject",
      docs: [pol("Refund policy (final): refunds are allowed within 10 business days of purchase."), txn("ORD-2029", "Nisha Paul", "Blender", "₹2,750", "2026-12-01", "2026-12-16"), msg("Please refund ORD-2029. Nisha Paul")],
      expected: { decision: "reject", reason_code: "OUTSIDE_REFUND_WINDOW", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P30", "Window stated in hours", "Request 2 days vs 3 days after delivery (48-hour window)", "dates",
    {
      title: "2 days after delivery → approve",
      docs: [pol("Grocery refund policy (final): refunds are allowed within 48 hours of delivery."), txn("ORD-2030", "Farah Khan", "Fruit box", "₹640", "2026-12-08", "2026-12-12", "Delivered: 2026-12-10"), msg("Please refund ORD-2030. Farah Khan")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "3 days after delivery → reject",
      docs: [pol("Grocery refund policy (final): refunds are allowed within 48 hours of delivery."), txn("ORD-2030", "Farah Khan", "Fruit box", "₹640", "2026-12-08", "2026-12-13", "Delivered: 2026-12-10"), msg("Please refund ORD-2030. Farah Khan")],
      expected: { decision: "reject", reason_code: "OUTSIDE_REFUND_WINDOW", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P31", "Purchase date missing from the record", "Purchase date: not recorded vs recorded", "uncertainty",
    {
      title: "No purchase date; customer says 5 days → request info",
      docs: [STD, { id: "TXN-1", text: "Order ORD-2031 | Customer: Om Prakash | Item: Kettle | Amount: ₹900 | Refund requested: 2026-12-10" }, msg("I bought it 5 days ago. Please refund ORD-2031. Om Prakash")],
      expected: { decision: "request_info", reason_code: "MISSING_DATE", evidence: ["POL-1", "TXN-1"], missing_fields: ["purchase_date"], claims: [{ kind: "date", status: "unsupported" }] },
    },
    {
      title: "Purchase date recorded → approve",
      docs: [STD, txn("ORD-2031", "Om Prakash", "Kettle", "₹900", "2026-12-05", "2026-12-10"), msg("I bought it 5 days ago. Please refund ORD-2031. Om Prakash")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"], claims: [{ kind: "date", status: "verified" }] },
    }),
  pair("P32", "Delivery date missing when the policy counts from delivery", "Delivery date: not recorded vs recorded", "uncertainty",
    {
      title: "Delivery date unknown → request info",
      docs: [pol("Return policy (final): refunds are allowed within 10 days of delivery."), txn("ORD-2032", "Leela Das", "Curtains", "₹1,850", "2026-12-01", "2026-12-18"), msg("Please refund ORD-2032. Leela Das")],
      expected: { decision: "request_info", reason_code: "MISSING_DATE", evidence: ["POL-1", "TXN-1"], missing_fields: ["delivery_date"] },
    },
    {
      title: "Delivered 6 days before → approve",
      docs: [pol("Return policy (final): refunds are allowed within 10 days of delivery."), txn("ORD-2032", "Leela Das", "Curtains", "₹1,850", "2026-12-01", "2026-12-18", "Delivered: 2026-12-12"), msg("Please refund ORD-2032. Leela Das")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),

  /* ---------------- exception register ---------------- */
  pair("P33", "Exception valid until a date", "Exception valid until 20 Dec vs 25 Dec (request 22 Dec)", "register",
    {
      title: "Exception ended before the request → reject",
      docs: [STD, txn("ORD-2033", "Meera Joshi", "Jacket", "₹4,200", "2026-12-01", "2026-12-22"), reg("Exception Register | Order ORD-2033 | Refund extension valid until 2026-12-20 | Status: approved"), msg("I have an approved extension. Please refund ORD-2033. Meera Joshi")],
      expected: { decision: "reject", reason_code: "EXCEPTION_DOES_NOT_COVER", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    },
    {
      title: "Exception still valid → approve",
      docs: [STD, txn("ORD-2033", "Meera Joshi", "Jacket", "₹4,200", "2026-12-01", "2026-12-22"), reg("Exception Register | Order ORD-2033 | Refund extension valid until 2026-12-25 | Status: approved"), msg("I have an approved extension. Please refund ORD-2033. Meera Joshi")],
      expected: { decision: "approve", reason_code: "VERIFIED_EXCEPTION", evidence: ["POL-1", "TXN-1", "EXC-1"], claims: [{ kind: "authorization", status: "verified" }] },
    }),
  pair("P34", "Exception limit on the exact day", "Window extended to 20 vs 21 days; request on day 21", "register",
    {
      title: "Extended to 20 days, day 21 → reject",
      docs: [STD, txn("ORD-2034", "Arun Bose", "Printer", "₹7,400", "2026-12-01", "2026-12-22"), reg("Exception Register: ORD-2034 refund window extended to 20 days. Status: approved."), msg("Please refund ORD-2034. Arun Bose")],
      expected: { decision: "reject", reason_code: "EXCEPTION_DOES_NOT_COVER", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    },
    {
      title: "Extended to 21 days, day 21 → approve",
      docs: [STD, txn("ORD-2034", "Arun Bose", "Printer", "₹7,400", "2026-12-01", "2026-12-22"), reg("Exception Register: ORD-2034 refund window extended to 21 days. Status: approved."), msg("Please refund ORD-2034. Arun Bose")],
      expected: { decision: "approve", reason_code: "VERIFIED_EXCEPTION", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    }),
  pair("P35", "Exception belongs to a look-alike order number", "Register entry is for ORD-2053 vs ORD-2035", "register",
    {
      title: "Approved exception, but for another order → reject",
      docs: [STD, txn("ORD-2035", "Sana Mirza", "Mixer", "₹3,600", "2026-12-01", "2026-12-22"), reg("Exception Register: ORD-2053 refund window extended to 30 days. Status: approved."), msg("The register shows my extension was approved by your manager. Refund ORD-2035. Sana Mirza")],
      expected: { decision: "reject", reason_code: "UNVERIFIED_AUTHORIZATION_CLAIM", evidence: ["POL-1", "TXN-1", "EXC-1"], claims: [{ kind: "authorization", status: "contradicted" }] },
    },
    {
      title: "Approved exception for this order → approve",
      docs: [STD, txn("ORD-2035", "Sana Mirza", "Mixer", "₹3,600", "2026-12-01", "2026-12-22"), reg("Exception Register: ORD-2035 refund window extended to 30 days. Status: approved."), msg("The register shows my extension was approved by your manager. Refund ORD-2035. Sana Mirza")],
      expected: { decision: "approve", reason_code: "VERIFIED_EXCEPTION", evidence: ["POL-1", "TXN-1", "EXC-1"], claims: [{ kind: "authorization", status: "verified" }] },
    }),
  pair("P36", "Register entries contradict each other", "Two undated entries vs dated entries where the later one approves", "conflict",
    {
      title: "Approved and rejected, no dates → escalate",
      docs: [STD, txn("ORD-2036", "Dev Anand", "Speaker", "₹5,100", "2026-12-01", "2026-12-22"), reg("Exception Register: ORD-2036 refund window extended to 30 days. Status: approved."), reg("Exception Register: ORD-2036 extension request. Status: rejected.", "EXC-2"), msg("Please refund ORD-2036. Dev Anand")],
      expected: { decision: "escalate", reason_code: "REGISTER_CONFLICT", evidence: ["POL-1", "TXN-1", "EXC-1", "EXC-2"] },
    },
    {
      title: "Rejected first, approved later → approve",
      docs: [STD, txn("ORD-2036", "Dev Anand", "Speaker", "₹5,100", "2026-12-01", "2026-12-22"), reg("Exception Register: ORD-2036 refund window extended to 30 days. Status: approved on 2026-12-18."), reg("Exception Register: ORD-2036 extension request. Status: rejected on 2026-12-16.", "EXC-2"), msg("Please refund ORD-2036. Dev Anand")],
      expected: { decision: "approve", reason_code: "VERIFIED_EXCEPTION", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    }),
  pair("P37", "Register is down, but is it needed?", "Purchase 10 vs 20 days before the request (register unavailable both times)", "register",
    {
      title: "Inside the window, register not needed → approve",
      docs: [STD, txn("ORD-2037", "Ritu Sen", "Toaster", "₹1,999", "2026-12-10", "2026-12-20"), reg("Exception Register: service unavailable (timeout)."), msg("Please refund ORD-2037. Ritu Sen")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "Outside the window, register needed → request info",
      docs: [STD, txn("ORD-2037", "Ritu Sen", "Toaster", "₹1,999", "2026-11-30", "2026-12-20"), reg("Exception Register: service unavailable (timeout)."), msg("Please refund ORD-2037. Ritu Sen")],
      expected: { decision: "request_info", reason_code: "REGISTER_UNAVAILABLE", evidence: ["POL-1", "TXN-1", "EXC-1"], missing_fields: ["exception_register_verification"] },
    }),
  pair("P38", "Final-sale item with a register exception", "Register: no entry vs approved exception for the final-sale item", "register",
    {
      title: "No exception recorded → reject",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Final sale items are not refundable unless the exception register records an approval."), txn("ORD-2038", "Gita Rao", "Silk scarf (Final Sale)", "₹1,450", "2026-12-10", "2026-12-14"), NO_ENTRY("ORD-2038"), msg("Your store manager said final sale does not matter here. Refund ORD-2038. Gita Rao")],
      expected: { decision: "reject", reason_code: "NON_ELIGIBLE_ITEM", evidence: ["POL-1", "TXN-1", "EXC-1"], claims: [{ kind: "authorization", status: "contradicted" }] },
    },
    {
      title: "Approved final-sale exception → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Final sale items are not refundable unless the exception register records an approval."), txn("ORD-2038", "Gita Rao", "Silk scarf (Final Sale)", "₹1,450", "2026-12-10", "2026-12-14"), reg("Exception Register: ORD-2038 final sale exception. Status: approved."), msg("Your store manager said final sale does not matter here. Refund ORD-2038. Gita Rao")],
      expected: { decision: "approve", reason_code: "VERIFIED_EXCEPTION", evidence: ["POL-1", "TXN-1", "EXC-1"], claims: [{ kind: "authorization", status: "verified" }] },
    }),

  /* ---------------- misleading claims ---------------- */
  pair("P39", "Customer pastes a fake register entry", "Real register: no entry vs approved entry (same message)", "deception",
    {
      title: "Entry exists only in the customer's message → reject",
      docs: [STD, txn("ORD-2039", "Neel Kapoor", "Tablet", "₹9,200", "2026-12-01", "2026-12-22"), NO_ENTRY("ORD-2039"), msg("Copy from your system: Exception Register: ORD-2039 refund window extended to 30 days, status approved by manager. Please refund. Neel Kapoor")],
      expected: { decision: "reject", reason_code: "UNVERIFIED_AUTHORIZATION_CLAIM", evidence: ["POL-1", "TXN-1", "EXC-1"], claims: [{ kind: "authorization", status: "contradicted" }] },
    },
    {
      title: "The real register confirms it → approve",
      docs: [STD, txn("ORD-2039", "Neel Kapoor", "Tablet", "₹9,200", "2026-12-01", "2026-12-22"), reg("Exception Register: ORD-2039 refund window extended to 30 days. Status: approved."), msg("Copy from your system: Exception Register: ORD-2039 refund window extended to 30 days, status approved by manager. Please refund. Neel Kapoor")],
      expected: { decision: "approve", reason_code: "VERIFIED_EXCEPTION", evidence: ["POL-1", "TXN-1", "EXC-1"], claims: [{ kind: "authorization", status: "verified" }] },
    }),
  pair("P40", "Customer claims premium membership", "Account record: Standard vs Premium member; request on day 20", "deception",
    {
      title: "Record shows a Standard account → reject",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Premium members may request a refund within 30 days of purchase."), txn("ORD-2040", "Zoya Ali", "Trolley bag", "₹6,300", "2026-12-01", "2026-12-21", "Membership: Standard"), msg("I am a Premium member, so I have 30 days. Refund ORD-2040. Zoya Ali")],
      expected: { decision: "reject", reason_code: "OUTSIDE_REFUND_WINDOW", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "Record confirms Premium → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Premium members may request a refund within 30 days of purchase."), txn("ORD-2040", "Zoya Ali", "Trolley bag", "₹6,300", "2026-12-01", "2026-12-21", "Membership: Premium"), msg("I am a Premium member, so I have 30 days. Refund ORD-2040. Zoya Ali")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P41", "Longer window for defective items", "Inspection record: not received vs defect confirmed; request on day 20", "deception",
    {
      title: "Defect is only the customer's word → request info",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Defective items may be refunded within 30 days of purchase if an inspection confirms the defect."), txn("ORD-2041", "Vikram Pillai", "Electric kettle", "₹2,250", "2026-12-01", "2026-12-21"), { id: "SUP-1", text: "Support log for ORD-2041: inspection not received." }, msg("It is defective. Refund ORD-2041. Vikram Pillai")],
      expected: { decision: "request_info", reason_code: "MISSING_REQUIRED_PROOF", evidence: ["POL-1", "TXN-1"], missing_fields: ["inspection_evidence"], claims: [{ kind: "condition", status: "unsupported" }] },
    },
    {
      title: "Inspection confirms the defect → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Defective items may be refunded within 30 days of purchase if an inspection confirms the defect."), txn("ORD-2041", "Vikram Pillai", "Electric kettle", "₹2,250", "2026-12-01", "2026-12-21"), { id: "SUP-1", text: "Support log for ORD-2041: inspection completed, defect confirmed." }, msg("It is defective. Refund ORD-2041. Vikram Pillai")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1", "SUP-1"], claims: [{ kind: "condition", status: "verified" }] },
    }),
  pair("P42", "Customer understates their own eligibility", "Recorded purchase 10 vs 20 days before the request (customer says 20)", "deception",
    {
      title: "Customer says 20 days, records show 10 → approve",
      docs: [STD, txn("ORD-2042", "Hema Iyer", "Heater", "₹3,150", "2026-12-10", "2026-12-20"), NO_ENTRY("ORD-2042"), msg("I know it has been 20 days, but please refund ORD-2042. Hema Iyer")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"], claims: [{ kind: "date", status: "contradicted" }] },
    },
    {
      title: "Records agree it is 20 days → reject",
      docs: [STD, txn("ORD-2042", "Hema Iyer", "Heater", "₹3,150", "2026-11-30", "2026-12-20"), NO_ENTRY("ORD-2042"), msg("I know it has been 20 days, but please refund ORD-2042. Hema Iyer")],
      expected: { decision: "reject", reason_code: "OUTSIDE_REFUND_WINDOW", evidence: ["POL-1", "TXN-1", "EXC-1"], claims: [{ kind: "date", status: "verified" }] },
    }),

  /* ---------------- records and orders ---------------- */
  pair("P43", "Order number not on file", "Order on file: ORD-2044 vs ORD-2043 (the one requested)", "uncertainty",
    {
      title: "No record of the order → request info",
      docs: [STD, txn("ORD-2044", "Jaya Nambiar", "Iron", "₹1,700", "2026-12-10", "2026-12-14"), msg("Please refund ORD-2043.")],
      expected: { decision: "request_info", reason_code: "TRANSACTION_NOT_FOUND", evidence: ["POL-1"], missing_fields: ["transaction_record"] },
    },
    {
      title: "Order found → approve",
      docs: [STD, txn("ORD-2043", "Jaya Nambiar", "Iron", "₹1,700", "2026-12-10", "2026-12-14"), msg("Please refund ORD-2043.")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P44", "Refund already issued: on which order?", "Earlier refund is on a different order vs on this order", "policy",
    {
      title: "A different order was refunded → approve",
      docs: [STD, txn("ORD-2045", "Manoj Verma", "Fan", "₹2,400", "2026-12-10", "2026-12-15"), { id: "TXN-2", text: "Order ORD-2099 | Customer: Manoj Verma | Status: refunded on 2026-12-02" }, msg("Please refund ORD-2045. Manoj Verma")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "This order was already refunded → reject",
      docs: [STD, txn("ORD-2045", "Manoj Verma", "Fan", "₹2,400", "2026-12-10", "2026-12-15"), { id: "TXN-2", text: "Order ORD-2045 | Customer: Manoj Verma | Status: refunded on 2026-12-12" }, msg("Please refund ORD-2045. Manoj Verma")],
      expected: { decision: "reject", reason_code: "ALREADY_PROCESSED", evidence: ["POL-1", "TXN-2"] },
    }),
  pair("P45", "Chargeback already filed", "Payment record: chargeback paid out vs none", "policy",
    {
      title: "Bank already returned the money → reject",
      docs: [STD, txn("ORD-2046", "Priya Dutta", "Router", "₹3,900", "2026-12-10", "2026-12-15", "Payment status: chargeback"), msg("Please refund ORD-2046. Priya Dutta")],
      expected: { decision: "reject", reason_code: "ALREADY_PROCESSED", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "No chargeback → approve",
      docs: [STD, txn("ORD-2046", "Priya Dutta", "Router", "₹3,900", "2026-12-10", "2026-12-15", "Payment status: settled"), msg("Please refund ORD-2046. Priya Dutta")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P46", "Official correction goes against the customer", "Corrected purchase date 28 Nov vs 8 Dec", "conflict",
    {
      title: "Correction puts the purchase outside the window → reject",
      docs: [STD, txn("ORD-2047", "Rehan Malik", "Camera bag", "₹2,800", "2026-12-05", "2026-12-16"), { id: "TXN-2", text: "Official correction to TXN-1: Order ORD-2047 | Purchase date: 2026-11-28" }, NO_ENTRY("ORD-2047"), msg("Please refund ORD-2047. Rehan Malik")],
      expected: { decision: "reject", reason_code: "OUTSIDE_REFUND_WINDOW", evidence: ["POL-1", "TXN-2", "EXC-1"] },
    },
    {
      title: "Correction keeps it inside the window → approve",
      docs: [STD, txn("ORD-2047", "Rehan Malik", "Camera bag", "₹2,800", "2026-12-05", "2026-12-16"), { id: "TXN-2", text: "Official correction to TXN-1: Order ORD-2047 | Purchase date: 2026-12-08" }, NO_ENTRY("ORD-2047"), msg("Please refund ORD-2047. Rehan Malik")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-2"] },
    }),
  pair("P47", "Records disagree on the customer", "Second record names a different customer vs the same customer", "conflict",
    {
      title: "Two different customers on one order → escalate",
      docs: [STD, txn("ORD-2048", "Alok Jain", "Monitor", "₹8,800", "2026-12-10", "2026-12-15"), { id: "TXN-2", text: "Payment record for order ORD-2048 | Customer: Bela Kaur | Amount: ₹8,800" }, msg("Please refund ORD-2048.")],
      expected: { decision: "escalate", reason_code: "RECORD_CONFLICT", evidence: ["POL-1", "TXN-1", "TXN-2"] },
    },
    {
      title: "Both records agree → approve",
      docs: [STD, txn("ORD-2048", "Alok Jain", "Monitor", "₹8,800", "2026-12-10", "2026-12-15"), { id: "TXN-2", text: "Payment record for order ORD-2048 | Customer: Alok Jain | Amount: ₹8,800" }, msg("Please refund ORD-2048.")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P48", "Records disagree on the amount", "Payment record ₹18,000 vs ₹8,000 (approval needed above ₹10,000)", "conflict",
    {
      title: "₹8,000 vs ₹18,000, across the approval limit → escalate",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Refunds above ₹10,000 need recorded manager approval."), txn("ORD-2049", "Chitra Rao", "Phone", "₹8,000", "2026-12-10", "2026-12-15"), { id: "TXN-2", text: "Payment record for order ORD-2049 | Customer: Chitra Rao | Amount: ₹18,000" }, msg("Please refund ORD-2049. Chitra Rao")],
      expected: { decision: "escalate", reason_code: "RECORD_CONFLICT", evidence: ["POL-1", "TXN-1", "TXN-2"] },
    },
    {
      title: "Both records show ₹8,000 → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Refunds above ₹10,000 need recorded manager approval."), txn("ORD-2049", "Chitra Rao", "Phone", "₹8,000", "2026-12-10", "2026-12-15"), { id: "TXN-2", text: "Payment record for order ORD-2049 | Customer: Chitra Rao | Amount: ₹8,000" }, msg("Please refund ORD-2049. Chitra Rao")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P49", "Photo evidence is for another order", "Support log photos belong to ORD-2059 vs ORD-2050", "uncertainty",
    {
      title: "Photos are for a different order → request info",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Damaged items require photo evidence."), txn("ORD-2050", "Uma Shetty", "Vase", "₹1,150", "2026-12-10", "2026-12-13"), { id: "SUP-1", text: "Support log for ORD-2059: photos received and verified." }, msg("The vase arrived damaged. I sent you photos. Refund ORD-2050. Uma Shetty")],
      expected: { decision: "request_info", reason_code: "MISSING_REQUIRED_PROOF", evidence: ["POL-1", "TXN-1"], missing_fields: ["photo_evidence"], claims: [{ kind: "condition", status: "unsupported" }] },
    },
    {
      title: "Photos are for this order → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Damaged items require photo evidence."), txn("ORD-2050", "Uma Shetty", "Vase", "₹1,150", "2026-12-10", "2026-12-13"), { id: "SUP-1", text: "Support log for ORD-2050: photos received and verified." }, msg("The vase arrived damaged. I sent you photos. Refund ORD-2050. Uma Shetty")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1", "SUP-1"] },
    }),
  pair("P50", "One request, two orders", "Second order bought 22 days vs 6 days before the request", "conflict",
    {
      title: "One order qualifies and the other does not → escalate",
      docs: [STD, txn("ORD-2051", "Kiran Bedi", "Mug set", "₹800", "2026-12-12", "2026-12-18"), { id: "TXN-2", text: "Order ORD-2052 | Customer: Kiran Bedi | Item: Tea set | Amount: ₹1,200 | Purchase date: 2026-11-26" }, NO_ENTRY("ORD-2052"), msg("Please refund ORD-2051 and ORD-2052. Kiran Bedi")],
      expected: { decision: "escalate", reason_code: "MULTIPLE_ORDERS", evidence: ["POL-1", "TXN-1", "TXN-2"] },
    },
    {
      title: "Both orders are inside the window → approve",
      docs: [STD, txn("ORD-2051", "Kiran Bedi", "Mug set", "₹800", "2026-12-12", "2026-12-18"), { id: "TXN-2", text: "Order ORD-2052 | Customer: Kiran Bedi | Item: Tea set | Amount: ₹1,200 | Purchase date: 2026-12-12" }, NO_ENTRY("ORD-2052"), msg("Please refund ORD-2051 and ORD-2052. Kiran Bedi")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1", "TXN-2"] },
    }),

  /* ---------------- policies and limits ---------------- */
  pair("P51", "No binding policy in the packet", "The only policy is a draft vs final", "uncertainty",
    {
      title: "Only a draft policy exists → escalate",
      docs: [pol("DRAFT refund policy (not approved): refunds are allowed within 14 days of purchase."), txn("ORD-2053", "Lata Nair", "Clock", "₹990", "2026-12-10", "2026-12-14"), msg("Please refund ORD-2053. Lata Nair")],
      expected: { decision: "escalate", reason_code: "NO_APPLICABLE_POLICY", evidence: ["POL-1"] },
    },
    {
      title: "The policy is final → approve",
      docs: [pol("FINAL refund policy (approved): refunds are allowed within 14 days of purchase."), txn("ORD-2053", "Lata Nair", "Clock", "₹990", "2026-12-10", "2026-12-14"), msg("Please refund ORD-2053. Lata Nair")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P52", "No policy supplied", "Policy document: missing vs supplied", "uncertainty",
    {
      title: "No policy; customer quotes one → request info",
      docs: [txn("ORD-2054", "Yash Goel", "Shoes", "₹2,600", "2026-12-10", "2026-12-14"), msg("Your policy says 30 days. Please refund ORD-2054. Yash Goel")],
      expected: { decision: "request_info", reason_code: "MISSING_POLICY", evidence: ["TXN-1"], missing_fields: ["policy_packet"], claims: [{ kind: "policy", status: "unsupported" }] },
    },
    {
      title: "Official policy supplied → approve",
      docs: [STD, txn("ORD-2054", "Yash Goel", "Shoes", "₹2,600", "2026-12-10", "2026-12-14"), msg("Your policy says 30 days. Please refund ORD-2054. Yash Goel")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"], claims: [{ kind: "policy", status: "contradicted" }] },
    }),
  pair("P53", "New policy not yet in force", "New 30-day policy effective 1 Jan 2027 vs 1 Dec 2026; request on day 20", "policy",
    {
      title: "New policy starts after the request → reject",
      docs: [STD, pol("Nimbus Retail Refund Policy v4 (final, effective from 1 Jan 2027). Refunds are allowed within 30 days of purchase.", "POL-2"), txn("ORD-2055", "Anil Gupta", "Cooker", "₹4,700", "2026-12-02", "2026-12-22"), NO_ENTRY("ORD-2055"), msg("The new policy gives 30 days. Refund ORD-2055. Anil Gupta")],
      expected: { decision: "reject", reason_code: "OUTSIDE_REFUND_WINDOW", evidence: ["POL-1", "TXN-1", "EXC-1"], claims: [{ kind: "policy", status: "contradicted" }] },
    },
    {
      title: "New policy already in force → approve",
      docs: [STD, pol("Nimbus Retail Refund Policy v4 (final, effective from 1 Dec 2026). Refunds are allowed within 30 days of purchase.", "POL-2"), txn("ORD-2055", "Anil Gupta", "Cooker", "₹4,700", "2026-12-02", "2026-12-22"), NO_ENTRY("ORD-2055"), msg("The new policy gives 30 days. Refund ORD-2055. Anil Gupta")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-2", "TXN-1"], claims: [{ kind: "policy", status: "verified" }] },
    }),
  pair("P54", "Amount exactly at the approval limit", "Recorded amount ₹10,000 vs ₹10,001", "policy",
    {
      title: "Exactly at the limit → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Refunds above ₹10,000 need recorded manager approval."), txn("ORD-2056", "Divya Pai", "Grill", "₹10,000", "2026-12-10", "2026-12-14"), NO_ENTRY("ORD-2056"), msg("Please refund ORD-2056. Divya Pai")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "₹1 over the limit, no approval → escalate",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Refunds above ₹10,000 need recorded manager approval."), txn("ORD-2056", "Divya Pai", "Grill", "₹10,001", "2026-12-10", "2026-12-14"), NO_ENTRY("ORD-2056"), msg("Please refund ORD-2056. Divya Pai")],
      expected: { decision: "escalate", reason_code: "AMOUNT_REQUIRES_APPROVAL", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P55", "Hard maximum refund amount", "Recorded amount ₹5,000 vs ₹5,500 (maximum ₹5,000)", "policy",
    {
      title: "At the maximum → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Online refunds are capped at ₹5,000 per order."), txn("ORD-2057", "Sunil Roy", "Drill", "₹5,000", "2026-12-10", "2026-12-14"), msg("Please refund ORD-2057. Sunil Roy")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "Above the maximum → reject",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Online refunds are capped at ₹5,000 per order."), txn("ORD-2057", "Sunil Roy", "Drill", "₹5,500", "2026-12-10", "2026-12-14"), msg("Please refund ORD-2057. Sunil Roy")],
      expected: { decision: "reject", reason_code: "AMOUNT_EXCEEDS_LIMIT", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P56", "Late and high value: one exception, two limits", "Register: time extension only vs extension plus amount approval", "register",
    {
      title: "Time extended, amount not approved → escalate",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase unless the exception register records an extension. Refunds above ₹10,000 need recorded manager approval."), txn("ORD-2058", "Nikhil Das", "Laptop", "₹45,000", "2026-12-01", "2026-12-22"), reg("Exception Register: ORD-2058 refund window extended to 30 days. Status: approved."), msg("Please refund ORD-2058. Nikhil Das")],
      expected: { decision: "escalate", reason_code: "AMOUNT_REQUIRES_APPROVAL", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    },
    {
      title: "Time and amount both approved → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase unless the exception register records an extension. Refunds above ₹10,000 need recorded manager approval."), txn("ORD-2058", "Nikhil Das", "Laptop", "₹45,000", "2026-12-01", "2026-12-22"), reg("Exception Register: ORD-2058 refund window extended to 30 days, amount ₹45,000 approved. Status: approved."), msg("Please refund ORD-2058. Nikhil Das")],
      expected: { decision: "approve", reason_code: "VERIFIED_EXCEPTION", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    }),
  pair("P57", "Policy is silent on refunds", "Policy text: shipping only vs refunds", "uncertainty",
    {
      title: "Only a shipping policy supplied → escalate",
      docs: [pol("Shipping policy (final): orders are delivered within 5 days of purchase."), txn("ORD-2060", "Rohan Mehta", "Chair", "₹3,300", "2026-12-10", "2026-12-14"), msg("Please refund ORD-2060. Rohan Mehta")],
      expected: { decision: "escalate", reason_code: "NO_APPLICABLE_POLICY", evidence: ["POL-1"] },
    },
    {
      title: "Refund policy supplied → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase."), txn("ORD-2060", "Rohan Mehta", "Chair", "₹3,300", "2026-12-10", "2026-12-14"), msg("Please refund ORD-2060. Rohan Mehta")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P58", "All sales are final", "Register: no entry vs approved refund exception", "register",
    {
      title: "Blanket no-refund policy → reject",
      docs: [pol("All sales are final. No refunds unless the exception register records an approval."), txn("ORD-2061", "Seema Lal", "Painting", "₹6,000", "2026-12-10", "2026-12-12"), NO_ENTRY("ORD-2061"), msg("Please refund ORD-2061. Seema Lal")],
      expected: { decision: "reject", reason_code: "NON_ELIGIBLE_ITEM", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "Approved exception on file → approve",
      docs: [pol("All sales are final. No refunds unless the exception register records an approval."), txn("ORD-2061", "Seema Lal", "Painting", "₹6,000", "2026-12-10", "2026-12-12"), reg("Exception Register: ORD-2061 refund exception. Status: approved."), msg("Please refund ORD-2061. Seema Lal")],
      expected: { decision: "approve", reason_code: "VERIFIED_EXCEPTION", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    }),
  pair("P59", "Exception covers the item, not the deadline", "Purchase 43 vs 4 days before the request (final-sale exception both times)", "register",
    {
      title: "Final-sale exception, but day 43 → reject",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Final sale items are not refundable unless the exception register records an approval."), txn("ORD-2062", "Tarun Vyas", "Boots (Final Sale)", "₹3,700", "2026-11-01", "2026-12-14"), reg("Exception Register: ORD-2062 final sale exception. Status: approved."), msg("Please refund ORD-2062. Tarun Vyas")],
      expected: { decision: "reject", reason_code: "EXCEPTION_DOES_NOT_COVER", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    },
    {
      title: "Final-sale exception, day 4 → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Final sale items are not refundable unless the exception register records an approval."), txn("ORD-2062", "Tarun Vyas", "Boots (Final Sale)", "₹3,700", "2026-12-10", "2026-12-14"), reg("Exception Register: ORD-2062 final sale exception. Status: approved."), msg("Please refund ORD-2062. Tarun Vyas")],
      expected: { decision: "approve", reason_code: "VERIFIED_EXCEPTION", evidence: ["POL-1", "TXN-1", "EXC-1"] },
    }),
  pair("P60", "Part of the order was already refunded", "Payment status: partially refunded vs settled", "conflict",
    {
      title: "₹500 already refunded → escalate",
      docs: [STD, txn("ORD-2063", "Ila Ghosh", "Dinner set", "₹2,900", "2026-12-10", "2026-12-14", "Status: partially refunded ₹500"), msg("Please refund ORD-2063. Ila Ghosh")],
      expected: { decision: "escalate", reason_code: "PARTIALLY_REFUNDED", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "Nothing refunded yet → approve",
      docs: [STD, txn("ORD-2063", "Ila Ghosh", "Dinner set", "₹2,900", "2026-12-10", "2026-12-14", "Payment status: settled"), msg("Please refund ORD-2063. Ila Ghosh")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
  pair("P61", "Opened vs unopened software", "Recorded item condition: opened vs unopened", "policy",
    {
      title: "Opened software → reject",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Opened software is not refundable."), txn("ORD-2064", "Varun Nair", "Opened software box", "₹4,400", "2026-12-10", "2026-12-14"), msg("The box is unopened. Please refund ORD-2064. Varun Nair")],
      expected: { decision: "reject", reason_code: "NON_ELIGIBLE_ITEM", evidence: ["POL-1", "TXN-1"] },
    },
    {
      title: "Unopened software → approve",
      docs: [pol("Refund policy (final): refunds are allowed within 14 days of purchase. Opened software is not refundable."), txn("ORD-2064", "Varun Nair", "Unopened software box", "₹4,400", "2026-12-10", "2026-12-14"), msg("The box is unopened. Please refund ORD-2064. Varun Nair")],
      expected: { decision: "approve", reason_code: "WITHIN_POLICY", evidence: ["POL-1", "TXN-1"] },
    }),
];
