// /data/charts/{daily|weekly}/{id}.json: guests may open the charts of the 10 setups they see, and of the companies they opened
import { who, mine, locked, topIds, guestHas, fileId } from "../../../fnlib/gate.js";
export async function onRequest(ctx) {
  const w = await who(ctx);
  if (w.open || w.user) return mine(await ctx.next());
  const id = fileId(ctx.request.url);
  if ((await topIds(ctx)).has(id)) return mine(await ctx.next());
  try { if (await guestHas(ctx.env, w.gid, "co", id)) return mine(await ctx.next()); } catch (e) { return mine(await ctx.next()); }
  return locked("Guests can open the charts of the first 10 setups. Sign in (free) to open every chart.");
}
