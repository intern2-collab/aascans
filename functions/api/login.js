// POST /api/login {email, password}: 10 failed tries for one email, or 30 from one address (an office shares one), in
// 15 minutes lock further tries until the window passes.
import { json, fail, readBody, checkPassword, startSession, sessionCookie, now, logEvent } from "../../fnlib/auth.js";

export async function onRequestPost({ request, env }) {
  const b = await readBody(request).catch(() => ({}));
  const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || "");
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const since = new Date(Date.now() - 15 * 60e3).toISOString();
  const keys = ["e:" + email, "i:" + ip];
  const cnt = async k => (await env.DB.prepare("SELECT COUNT(*) AS n FROM attempts WHERE k = ? AND at > ?").bind(k, since).first()).n;
  if ((await cnt(keys[0])) >= 10 || (await cnt(keys[1])) >= 30) return fail("Too many failed tries. Wait 15 minutes and try again.", 429);
  const u = await env.DB.prepare("SELECT id, pass, active FROM users WHERE email = ?").bind(email).first();
  const ok = await checkPassword(pw, u && u.pass);
  if (!u || !ok || !u.active) {
    await env.DB.batch(keys.map(k => env.DB.prepare("INSERT INTO attempts (k, at) VALUES (?, ?)").bind(k, now())));
    await env.DB.prepare("DELETE FROM attempts WHERE at < ?").bind(new Date(Date.now() - 864e5).toISOString()).run();
    return fail(u && ok && !u.active ? "This account is blocked. Contact the site owner." : u && !u.pass ? "No password set yet: sign in with an email code" : "Wrong email or password", 401);
  }
  await env.DB.prepare("DELETE FROM attempts WHERE k = ?").bind(keys[0]).run();
  const tok = await startSession(env, u.id, "password");
  await logEvent(env, u.id, "login", "password");
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(tok) });
}
