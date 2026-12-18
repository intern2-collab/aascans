// /data/co/{id}.json (a company's fundamentals): guests may open GUEST.companies companies in 30 days
import { who, mine, locked, guestUse, fileId, GUEST, FULL } from "../../../fnlib/gate.js";
export async function onRequest(ctx) {
  const w = await who(ctx);
  if (w.open || w.user) return mine(await ctx.next());
  let ok = true;
  try { ok = await guestUse(ctx.env, w.gid, "co", fileId(ctx.request.url), GUEST.companies); } catch (e) { ok = true; }
  return ok ? mine(await ctx.next())
    : locked(`The free preview shows ${GUEST.companies} companies. ${FULL}`);
}
