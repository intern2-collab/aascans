// /data/sgc/*: the ETF scan (list, ETF pages, ETF rotation) is for members. India / US rotation: guests get every stock's
// numbers with its symbol and name removed, so the sector bubbles and sector table are exact while the companies stay
// locked (X-Locked-Total marks the file as a guest's copy).
import { who, mine, locked, FULL } from "../../../fnlib/gate.js";
export async function onRequest(ctx) {
  const path = new URL(ctx.request.url).pathname;
  const rrg = /\/rrg_(in|us)\.json$/.test(path);
  const etf = /\/sgc\/(etf\/[^/]+|scan|rrg_etf)\.json$/.test(path);
  if (!rrg && !etf) return ctx.next();
  const w = await who(ctx);
  if (w.open || w.user) return mine(await ctx.next());
  if (etf) return locked(`The ETF scan is for members. ${FULL}`);
  const res = await ctx.env.ASSETS.fetch(new URL(path, ctx.request.url));    // whole file, never "not modified" (see scans)
  if (!res.ok) return res;
  const T = await res.json(), all = T.rows || [];
  T.rows = all.map((r, i) => ({ ...r, s: "#" + (i + 1), n: "" }));
  return new Response(JSON.stringify(T), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store",
    "X-Locked-Total": String(all.length) } });
}
