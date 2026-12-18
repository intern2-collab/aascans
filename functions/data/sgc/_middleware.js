// /data/sgc/*: India and US stock rotation (rrg_in / rrg_us) are for members; the ETF scan stays open
import { who, mine, locked } from "../../../fnlib/gate.js";
export async function onRequest(ctx) {
  if (!/\/rrg_(in|us)\.json$/.test(new URL(ctx.request.url).pathname)) return ctx.next();
  const w = await who(ctx);
  return w.open || w.user ? mine(await ctx.next()) : locked("Rotation is for members. Sign in (free) to see it.");
}
