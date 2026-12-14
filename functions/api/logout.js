import { json, endSession, clearCookie } from "../../fnlib/auth.js";
export async function onRequestPost({ request, env }) {
  await endSession(request, env);
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie });
}
