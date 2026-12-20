/**
 * Vercel Node function entry. Vercel routes every /api/* request here (see scripts/build-vercel.ts);
 * the original path is preserved in req.url, so Hono's routing works unchanged.
 */
import { getRequestListener } from "@hono/node-server";
import { app } from "./server";

export default getRequestListener(app.fetch);
