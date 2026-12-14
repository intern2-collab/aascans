// Every /api request: the database must be bound; a change (POST / DELETE) must come from this site's own pages
// (Origin check, on top of the SameSite=Strict cookie); the logged-in user, if any, is put in data.user.
import { fail, currentUser } from "../../fnlib/auth.js";

export async function onRequest({ request, env, next, data }) {
  if (!env.DB) return fail("Logins are not set up yet on this site (no database)", 503);
  if (request.method !== "GET" && request.method !== "HEAD") {
    const origin = request.headers.get("Origin");
    if (!origin || origin !== new URL(request.url).origin) return fail("Refused: the request did not come from this site", 403);
    if (!(request.headers.get("Content-Type") || "").startsWith("application/json")) return fail("Send JSON", 415);
  }
  try {
    data.user = await currentUser(request, env);
    return await next();
  } catch (e) {
    return fail("Server error: " + (e && e.message ? e.message.slice(0, 200) : "unknown"), 500);
  }
}
