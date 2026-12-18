import { json, endSession, clearCookie, logEvent } from "../../fnlib/auth.js";
export async function onRequestPost({ request, env, data }) {
  if (data.user) await logEvent(env, data.user.id, "logout");
  await endSession(request, env);
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie });
}
