// /data/portfolio/*: model portfolios and their prices are for members
import { who, mine, locked, FULL } from "../../../fnlib/gate.js";
export async function onRequest(ctx) {
  const w = await who(ctx);
  if (w.open || w.user) return mine(await ctx.next());
  return locked(`Model portfolios are for members. ${FULL}`);
}
