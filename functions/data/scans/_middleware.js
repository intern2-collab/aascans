// /data/scans/{weekly|daily}.json (the pattern-scan lists): guests get the first 10 setups; X-Locked-Total says how many there are
import { who, mine, GUEST } from "../../../fnlib/gate.js";
export async function onRequest(ctx) {
  const w = await who(ctx);
  if (w.open || w.user) return mine(await ctx.next());
  // a guest: always the whole file from storage, never "not modified" (that would let the browser reuse a member's copy)
  const res = await ctx.env.ASSETS.fetch(new URL(new URL(ctx.request.url).pathname, ctx.request.url));
  if (!res.ok) return res;
  const rows = await res.json();
  return new Response(JSON.stringify(rows.slice(0, GUEST.setups)), { headers: { "Content-Type": "application/json",
    "Cache-Control": "no-store", "X-Locked-Total": String(rows.length) } });
}
