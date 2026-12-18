// /data/sgc/*: guests get the top 10 stocks of India / US rotation (X-Locked-Total says how many there are) and 2 ETF
// pages in 30 days; the ETF scan list itself is limited on the page
import { who, mine, locked, guestUse, fileId, GUEST, FULL } from "../../../fnlib/gate.js";
export async function onRequest(ctx) {
  const path = new URL(ctx.request.url).pathname;
  const rrg = /\/rrg_(in|us)\.json$/.test(path), etf = /\/sgc\/etf\/[^/]+\.json$/.test(path);
  if (!rrg && !etf) return ctx.next();
  const w = await who(ctx);
  if (w.open || w.user) return mine(await ctx.next());
  if (etf) {
    let ok = true;
    try { ok = await guestUse(ctx.env, w.gid, "etf", fileId(ctx.request.url), GUEST.etfs); } catch (e) { ok = true; }
    return ok ? mine(await ctx.next()) : locked(`The free preview shows ${GUEST.etfs} ETFs. ${FULL}`);
  }
  const res = await ctx.env.ASSETS.fetch(new URL(path, ctx.request.url));    // whole file, never "not modified" (see scans)
  if (!res.ok) return res;
  const T = await res.json(), all = T.rows || [];
  T.rows = [...all].sort((a, b) => (b.sc ?? -1e9) - (a.sc ?? -1e9)).slice(0, GUEST.rows);
  return new Response(JSON.stringify(T), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store",
    "X-Locked-Total": String(all.length) } });
}
