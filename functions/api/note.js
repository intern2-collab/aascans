// GET /api/note?m=IN&s=HAL - the company's business note (built weekly by tools/company_notes.py from its own filings).
// Guests: only for a company they have opened within their free preview (the company page counts it); members: all.
import { json, fail } from "../../fnlib/auth.js";
import { who, mine, locked, guestHas, FULL } from "../../fnlib/gate.js";
export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const p = new URL(request.url).searchParams;
  const m = (p.get("m") || "").toUpperCase(), s = (p.get("s") || "").toUpperCase();
  if (!["IN", "US"].includes(m) || !/^[A-Z0-9&.\-]{1,20}$/.test(s)) return fail("bad company");
  if (!env.DB) return json({ missing: true });
  const w = await who(ctx);
  if (!w.open && !w.user) {
    let ok = true;
    try { ok = await guestHas(env, w.gid, "co", `${m}_${s.replace(/[^A-Za-z0-9]+/g, "-")}`); } catch (e) { ok = true; }
    if (!ok) return locked(`Business notes are part of the free preview's 2 companies. ${FULL}`);
  }
  let r = null;
  try { r = await env.DB.prepare("SELECT name, docs, note, words, built_at FROM notes WHERE market = ? AND symbol = ? AND note IS NOT NULL").bind(m, s).first(); }
  catch (e) { r = null; }                                    // table not created yet
  if (!r) return mine(json({ missing: true }));
  const d = JSON.parse(r.docs || "{}");
  return mine(json({ name: r.name, words: r.words, built_at: r.built_at, docs: d.docs || {}, note: JSON.parse(r.note) }));
}
