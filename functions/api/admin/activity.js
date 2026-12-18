// Admin only. GET /api/admin/activity?days=30            -> the most used tabs, companies and searches, site-wide
//             GET /api/admin/activity?user=ID&days=30    -> the same for one member, plus their timeline
import { json, fail } from "../../../fnlib/auth.js";
export async function onRequestGet({ request, env, data }) {
  if (!data.user || data.user.role !== "admin") return fail("Admins only", 403);
  const q = new URL(request.url).searchParams;
  const days = Math.min(400, Math.max(1, Number(q.get("days")) || 30)), uid = Number(q.get("user")) || 0;
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const W = `at > ?${uid ? " AND user_id = ?" : ""}`, P = uid ? [since, uid] : [since];
  const all = (sql, ...x) => env.DB.prepare(sql).bind(...P, ...x).all().then(r => r.results);
  const [tabs, companies, searches, kinds, people] = await Promise.all([
    all(`SELECT page AS k, COUNT(*) AS n, COUNT(DISTINCT user_id) AS u FROM activity WHERE ${W} AND kind = 'view' AND page <> 'co' GROUP BY page ORDER BY n DESC LIMIT 20`),
    all(`SELECT item AS k, COUNT(*) AS n, COUNT(DISTINCT user_id) AS u FROM activity WHERE ${W} AND kind = 'view' AND page = 'co' GROUP BY item ORDER BY n DESC LIMIT 30`),
    all(`SELECT item AS k, COUNT(*) AS n, COUNT(DISTINCT user_id) AS u FROM activity WHERE ${W} AND kind = 'search' GROUP BY item ORDER BY n DESC LIMIT 30`),
    all(`SELECT kind AS k, COUNT(*) AS n FROM activity WHERE ${W} GROUP BY kind ORDER BY n DESC`),
    uid ? Promise.resolve([]) : all(`SELECT user_id AS id, COUNT(*) AS n, MAX(at) AS last FROM activity WHERE ${W} GROUP BY user_id ORDER BY n DESC LIMIT 50`)]);
  const out = { days, tabs, companies, searches, kinds, people };
  if (uid) out.timeline = (await env.DB.prepare("SELECT at, kind, page, item FROM activity WHERE user_id = ? ORDER BY at DESC LIMIT 400").bind(uid).all()).results;
  return json(out);
}
