// GET /live/quote?s=RKFORGE.NS,^NSEI,AAPL - near-live prices (Yahoo's public chart data, seconds behind the exchange).
// Public, no login and no database (it sits outside /api, so the login check never reads D1).
// Each symbol is kept 30 s in Cloudflare's edge cache, so however many pages are open, Yahoo is asked at most
// twice a minute per symbol. At most 40 symbols per request (the free plan allows 50 outside calls per request).
const OK = /^[\^A-Za-z0-9.&\-]{1,25}$/;

export async function onRequestGet({ request, waitUntil }) {
  const u = new URL(request.url);
  const syms = [...new Set((u.searchParams.get("s") || "").split(",").map(s => s.trim()).filter(s => OK.test(s)))].slice(0, 40);
  if (!syms.length) return new Response(JSON.stringify({ error: "no symbols" }), { status: 400, headers: { "Content-Type": "application/json" } });
  const cache = caches.default, q = {};
  await Promise.all(syms.map(async s => {
    const key = new Request(`${u.origin}/live/_q/${encodeURIComponent(s)}`);
    const hit = await cache.match(key);
    if (hit) { q[s] = await hit.json(); return; }
    try {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=1d`,
        { headers: { "User-Agent": "Mozilla/5.0 (AASCANS research site)" } });
      const m = r.ok ? (await r.json())?.chart?.result?.[0]?.meta : null;
      if (!m || typeof m.regularMarketPrice !== "number") { q[s] = null; return; }
      const t = m.regularMarketTime, off = m.gmtoffset || 0;
      q[s] = { p: m.regularMarketPrice, pc: m.chartPreviousClose ?? m.previousClose ?? null, t,
        d: new Date((t + off) * 1000).toISOString().slice(0, 10) };          // the trading day, in the exchange's own time
      waitUntil(cache.put(key, new Response(JSON.stringify(q[s]), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=30" } })));
    } catch (e) { q[s] = null; }
  }));
  return new Response(JSON.stringify({ q }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
