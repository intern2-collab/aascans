// Email codes (OTP).
// POST /api/otp {action: "send", purpose: "signup", email, name, phone, age, gender, consent: true}
//               {action: "send", purpose: "login", email}
//               {action: "verify", email, code}   -> signs in (and creates the account on sign-up)
// A code is 6 digits, valid 10 minutes, 5 wrong tries; only its SHA-256 is stored. At most 5 codes an hour per email
// and 20 per internet address.
import { json, fail, readBody, sha256, now, validEmail, startSession, sessionCookie, logEvent } from "../../fnlib/auth.js";
import { sendMail } from "../../fnlib/mail.js";

export const GENDERS = ["Male", "Female", "Other", "Prefer not to say"];

export async function onRequestPost({ request, env }) {
  const b = await readBody(request).catch(() => ({}));
  const email = String(b.email || "").trim().toLowerCase();
  if (!validEmail(email)) return fail("Enter a valid email");
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const user = await env.DB.prepare("SELECT id, active, pass FROM users WHERE email = ?").bind(email).first();

  if (b.action === "send") {
    const purpose = b.purpose === "signup" ? "signup" : "login";
    const hour = new Date(Date.now() - 3600e3).toISOString();
    const cnt = async k => (await env.DB.prepare("SELECT COUNT(*) AS n FROM attempts WHERE k = ? AND at > ?").bind(k, hour).first()).n;
    if ((await cnt("otp:e:" + email)) >= 5 || (await cnt("otp:i:" + ip)) >= 20) return fail("Too many codes asked for. Wait an hour and try again.", 429);
    let profile = null;
    if (purpose === "signup") {
      if (user) return fail("This email already has an account. Sign in instead.");
      const name = String(b.name || "").trim().replace(/\s+/g, " ").slice(0, 80);
      const phone = String(b.phone || "").replace(/[^\d+]/g, "").slice(0, 16);
      const age = Math.round(Number(b.age)), gender = String(b.gender || "");
      if (name.length < 2) return fail("Enter your name");
      if (!/^\+?\d{10,15}$/.test(phone)) return fail("Enter a valid mobile number (10 digits, or with the country code)");
      if (!(age >= 13 && age <= 110)) return fail("Enter your age (13 or over)");
      if (!GENDERS.includes(gender)) return fail("Choose a gender option");
      if (b.consent !== true) return fail("Tick the box to agree to how your details are used");
      profile = JSON.stringify({ name, phone, age, gender });
    } else {
      if (!user) return fail("No account with this email yet. Create one first.", 404);
      if (!user.active) return fail("This account is blocked. Contact the site owner.", 403);
    }
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
    await env.DB.prepare(`INSERT OR REPLACE INTO otps (email, code, purpose, profile, created_at, expires_at, tries) VALUES (?, ?, ?, ?, ?, ?, 0)`)
      .bind(email, await sha256(email + ":" + code), purpose, profile, now(), new Date(Date.now() + 10 * 60e3).toISOString()).run();
    await env.DB.batch(["otp:e:" + email, "otp:i:" + ip].map(k => env.DB.prepare("INSERT INTO attempts (k, at) VALUES (?, ?)").bind(k, now())));
    try {
      await sendMail(env, email, `Your AASCANS code: ${code}`,
        `Your AASCANS ${purpose === "signup" ? "sign-up" : "sign-in"} code is ${code}\n\nIt expires in 10 minutes. ` +
        `If you did not ask for it, you can ignore this email.\n\nAASCANS - https://aascans.pages.dev`);
    } catch (e) {
      return fail("The code could not be emailed (" + String(e.message || e).slice(0, 160) + "). Try again later.", 502);
    }
    return json({ ok: true });
  }

  if (b.action === "verify") {
    const o = await env.DB.prepare("SELECT * FROM otps WHERE email = ?").bind(email).first();
    if (!o || o.expires_at < now() || o.tries >= 5) return fail("This code has expired. Ask for a new one.", 410);
    if (o.code !== (await sha256(email + ":" + String(b.code || "").replace(/\D/g, "")))) {
      await env.DB.prepare("UPDATE otps SET tries = tries + 1 WHERE email = ?").bind(email).run();
      return fail(o.tries >= 4 ? "Wrong code. Ask for a new one." : "Wrong code", 401);
    }
    await env.DB.prepare("DELETE FROM otps WHERE email = ?").bind(email).run();
    let id;
    if (o.purpose === "signup" && !user) {
      const p = JSON.parse(o.profile || "{}");
      id = (await env.DB.prepare(`INSERT INTO users (email, name, role, active, phone, age, gender, consent_at, created_at, updated_at)
          VALUES (?, ?, 'user', 1, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(email, p.name, p.phone, p.age, p.gender, now(), now(), now()).first()).id;
    } else {
      if (!user) return fail("No account with this email yet. Create one first.", 404);
      if (!user.active) return fail("This account is blocked. Contact the site owner.", 403);
      id = user.id;
    }
    const tok = await startSession(env, id, "otp");
    await logEvent(env, id, o.purpose === "signup" && !user ? "signup" : "login", "otp");
    return json({ ok: true, has_password: !!(user && user.pass) }, 200, { "Set-Cookie": sessionCookie(tok) });
  }
  return fail("Unknown action");
}
