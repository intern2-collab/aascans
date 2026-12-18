// /data/scans/{weekly|daily}.json (the pattern-scan lists): guests get the first 10 setups; X-Locked-Total says how many there are
import { who, mine, GUEST } from "../../../fnlib/gate.js";
export async function onRequest(ctx) {
  const w = await who(ctx);
  const res = await ctx.next();
  if (w.open || w.user || !res.ok) return mine(res);
  const rows = await res.json();
  return new Response(JSON.stringify(rows.slice(0, GUEST.setups)), { headers: { "Content-Type": "application/json",
    "Cache-Control": "no-store", "X-Locked-Total": String(rows.length) } });
}
