// Admin only. POST /api/admin/users/:id {action}: "reset" (new set-password link; logs the person out),
// "disable" / "enable" the login, "admin" / "user" (role). An admin cannot disable or demote themself.
import { json, fail, readBody, newInvite, audit, now } from "../../../../fnlib/auth.js";

export async function onRequestPost({ request, env, params, data }) {
  if (!data.user || data.user.role !== "admin") return fail("Admins only", 403);
  const id = Number(params.id) || 0, act = String((await readBody(request)).action || "");
  const u = await env.DB.prepare("SELECT id, email FROM users WHERE id = ?").bind(id).first();
  if (!u) return fail("No such user", 404);
  if (id === data.user.id && (act === "disable" || act === "user")) return fail("You cannot do that to your own login");
  const out = { ok: true };
  if (act === "reset") {
    out.link = `${new URL(request.url).origin}/#/invite/${await newInvite(env, id)}`;
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
  } else if (act === "disable" || act === "enable") {
    await env.DB.prepare("UPDATE users SET active = ?, updated_at = ? WHERE id = ?").bind(act === "enable" ? 1 : 0, now(), id).run();
    if (act === "disable") await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
  } else if (act === "admin" || act === "user") {
    await env.DB.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").bind(act, now(), id).run();
  } else return fail("Unknown action");
  await audit(env, data.user.id, act, id, u.email);
  return json(out);
}
