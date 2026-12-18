// Admin only. GET /api/admin/users: everyone's login (no passwords). POST /api/admin/users {email, name, role}:
// create a login and return its one-time 'set your password' link (valid 7 days) for the admin to send.
import { json, fail, readBody, newInvite, audit, validEmail, now } from "../../../fnlib/auth.js";

export async function onRequestGet({ env, data }) {
  if (!data.user || data.user.role !== "admin") return fail("Admins only", 403);
  const r = await env.DB.prepare(`SELECT u.id, u.email, u.name, u.role, u.active, u.created_at, u.pass IS NOT NULL AS has_password, u.phone, u.age, u.gender,
      (SELECT MAX(created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login,
      (SELECT MAX(at) FROM activity a WHERE a.user_id = u.id AND a.kind = 'logout') AS last_logout,
      (SELECT MAX(at) FROM activity a WHERE a.user_id = u.id) AS last_seen,
      (SELECT COUNT(*) FROM activity a WHERE a.user_id = u.id AND a.kind IN ('login', 'signup')) AS logins,
      (SELECT COUNT(*) FROM portfolios p WHERE p.user_id = u.id) AS portfolios FROM users u ORDER BY u.id`).all();
  return json({ users: r.results });
}
export async function onRequestPost({ request, env, data }) {
  if (!data.user || data.user.role !== "admin") return fail("Admins only", 403);
  const b = await readBody(request);
  const email = String(b.email || "").trim().toLowerCase(), name = String(b.name || "").trim().slice(0, 60);
  const role = b.role === "admin" ? "admin" : "user";
  if (!validEmail(email)) return fail("Enter a valid email");
  if (await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first()) return fail("That email already has a login");
  const u = await env.DB.prepare("INSERT INTO users (email, name, role, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?) RETURNING id")
    .bind(email, name, role, now(), now()).first();
  const tok = await newInvite(env, u.id);
  await audit(env, data.user.id, "create user", u.id, `${email} (${role})`);
  return json({ ok: true, id: u.id, link: `${new URL(request.url).origin}/#/invite/${tok}` });
}
