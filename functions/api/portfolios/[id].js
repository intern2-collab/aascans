// DELETE /api/portfolios/:id - stop tracking one of your own portfolios (removes it and its holdings).
// PATCH /api/portfolios/:id {name} - rename it.
import { json, fail, readBody } from "../../../fnlib/auth.js";

const own = (env, id, user) => env.DB.prepare("SELECT id FROM portfolios WHERE id = ? AND user_id = ?").bind(Number(id) || 0, user.id).first();

export async function onRequestDelete({ env, params, data }) {
  if (!data.user) return fail("Log in first", 401);
  const p = await own(env, params.id, data.user);
  if (!p) return fail("No such portfolio", 404);
  await env.DB.batch([env.DB.prepare("DELETE FROM holdings WHERE portfolio_id = ?").bind(p.id),
                      env.DB.prepare("DELETE FROM portfolios WHERE id = ?").bind(p.id)]);
  return json({ ok: true });
}
export async function onRequestPatch({ request, env, params, data }) {
  if (!data.user) return fail("Log in first", 401);
  const p = await own(env, params.id, data.user);
  if (!p) return fail("No such portfolio", 404);
  const name = String((await readBody(request)).name || "").trim().slice(0, 60);
  if (!name) return fail("Give the portfolio a name");
  await env.DB.prepare("UPDATE portfolios SET name = ? WHERE id = ?").bind(name, p.id).run();
  return json({ ok: true });
}
