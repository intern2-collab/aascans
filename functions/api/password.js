// POST /api/password {old, new}: change your own password (other sessions are logged out). No old password is needed
// to set the first one, or within 30 minutes of signing in with an email code (a forgotten password).
import { json, fail, readBody, checkPassword, hashPassword, pwProblem, startSession, sessionCookie, now } from "../../fnlib/auth.js";
export async function onRequestPost({ request, env, data }) {
  if (!data.user) return fail("Log in first", 401);
  const b = await readBody(request);
  const u = await env.DB.prepare("SELECT pass FROM users WHERE id = ?").bind(data.user.id).first();
  const fresh = data.user.via === "otp" && data.user.s_at > new Date(Date.now() - 30 * 60e3).toISOString();
  if (u && u.pass && !fresh && !(await checkPassword(String(b.old || ""), u.pass))) return fail("The current password is wrong", 401);
  const p = pwProblem(b.new); if (p) return fail(p);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET pass = ?, updated_at = ? WHERE id = ?").bind(await hashPassword(b.new), now(), data.user.id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(data.user.id)]);
  const tok = await startSession(env, data.user.id, data.user.via || "password");
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(tok) });
}
