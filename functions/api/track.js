// POST /api/track {events: [{k, p, i}]}: what a signed-in member opens and searches, sent by the pages in small batches.
// Shown only to the admin (Users page). Guests are not tracked.
import { json, readBody, now } from "../../fnlib/auth.js";
const KINDS = new Set(["view", "search", "chart", "download"]);
export async function onRequestPost({ request, env, data }) {
  if (!data.user) return json({ ok: false });
  const b = await readBody(request).catch(() => ({}));
  const ev = (Array.isArray(b.events) ? b.events : []).slice(0, 50).filter(e => e && KINDS.has(e.k));
  if (!ev.length) return json({ ok: true });
  const t = now();
  await env.DB.batch(ev.map(e => env.DB.prepare("INSERT INTO activity (user_id, at, kind, page, item) VALUES (?, ?, ?, ?, ?)")
    .bind(data.user.id, t, e.k, String(e.p || "").slice(0, 40), String(e.i || "").slice(0, 200))));
  if (Math.random() < 0.01) await env.DB.prepare("DELETE FROM activity WHERE at < ?").bind(new Date(Date.now() - 400 * 864e5).toISOString()).run();
  return json({ ok: true });
}
