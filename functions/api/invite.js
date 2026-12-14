// GET /api/invite?t=TOKEN -> whose link it is; POST /api/invite {token, password}: set the password and log in.
import { json, fail, readBody, sha256, hashPassword, pwProblem, startSession, sessionCookie, now } from "../../fnlib/auth.js";
const find = async (env, tok) => env.DB.prepare(`SELECT i.token, u.id, u.email, u.name FROM invites i JOIN users u ON u.id = i.user_id
    WHERE i.token = ? AND i.used_at IS NULL AND i.expires_at > ? AND u.active = 1`).bind(await sha256(String(tok || "")), now()).first();
export async function onRequestGet({ request, env }) {
  const r = await find(env, new URL(request.url).searchParams.get("t"));
  return r ? json({ email: r.email, name: r.name }) : fail("This link has expired or was already used. Ask the admin for a new one.", 404);
}
export async function onRequestPost({ request, env }) {
  const b = await readBody(request);
  const r = await find(env, b.token);
  if (!r) return fail("This link has expired or was already used. Ask the admin for a new one.", 404);
  const p = pwProblem(b.password); if (p) return fail(p);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET pass = ?, updated_at = ? WHERE id = ?").bind(await hashPassword(b.password), now(), r.id),
    env.DB.prepare("UPDATE invites SET used_at = ? WHERE token = ?").bind(now(), r.token),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(r.id)]);
  const tok = await startSession(env, r.id);
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(tok) });
}
