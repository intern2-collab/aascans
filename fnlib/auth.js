// Shared helpers for the AASCANS login and portfolio functions (Cloudflare Pages Functions, binding DB = D1 'aascans').
// Passwords: PBKDF2-SHA256, 100,000 rounds (Cloudflare's maximum), 16-byte salt. Sessions: a random 32-byte token in an
// HttpOnly, Secure, SameSite=Strict cookie; only its SHA-256 is stored, so a database copy cannot be used to log in.
export const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
export const fail = (msg, status = 400) => json({ detail: msg }, status);

const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
export const ITER = 100000;
export const PW_MIN = 10;

export async function hashPassword(pw, salt = crypto.getRandomValues(new Uint8Array(16)), iter = ITER) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256);
  return `pbkdf2$${iter}$${b64(salt)}$${b64(bits)}`;
}
export async function checkPassword(pw, stored) {
  const [alg, iter, salt, hash] = String(stored || "").split("$");
  if (alg !== "pbkdf2" || !hash) { await hashPassword(pw); return false; }     // same work whether or not the account exists
  const got = (await hashPassword(pw, unb64(salt), Number(iter))).split("$")[3];
  if (got.length !== hash.length) return false;
  let d = 0; for (let i = 0; i < got.length; i++) d |= got.charCodeAt(i) ^ hash.charCodeAt(i);
  return d === 0;
}
export function pwProblem(pw) {
  if (typeof pw !== "string" || pw.length < PW_MIN) return `The password needs at least ${PW_MIN} characters`;
  if (pw.length > 128) return "The password is too long (128 characters at most)";
  return "";
}
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
export const now = () => new Date().toISOString();

const COOKIE = "aas_s";
const tokenOf = req => ((req.headers.get("Cookie") || "").match(/(?:^|;\s*)aas_s=([a-f0-9]{64})/) || [])[1] || null;
export const sessionCookie = tok => `${COOKIE}=${tok}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${30 * 86400}`;
export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

export async function currentUser(req, env) {
  const tok = tokenOf(req);
  if (!tok) return null;
  return await env.DB.prepare(`SELECT u.id, u.email, u.name, u.role, s.via, s.created_at AS s_at FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`).bind(await sha256(tok), now()).first();
}
export async function startSession(env, userId, via = "password") {
  const tok = randomToken(), t = new Date();
  await env.DB.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at, via) VALUES (?, ?, ?, ?, ?)")
    .bind(await sha256(tok), userId, t.toISOString(), new Date(t.getTime() + 30 * 864e5).toISOString(), via).run();
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(t.toISOString()).run();
  return tok;
}
export async function endSession(req, env) {
  const tok = tokenOf(req);
  if (tok) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(await sha256(tok)).run();
}
export async function readBody(req) {
  const t = await req.text();
  if (t.length > 20000) throw new Error("request too large");
  return t ? JSON.parse(t) : {};
}
// a one-time link to set a password (new user, or a reset by the admin): valid 7 days; only its SHA-256 is stored
export async function newInvite(env, userId) {
  const tok = randomToken(), t = new Date();
  await env.DB.prepare("UPDATE invites SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(t.toISOString(), userId).run();
  await env.DB.prepare("INSERT INTO invites (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(tok), userId, t.toISOString(), new Date(t.getTime() + 7 * 864e5).toISOString()).run();
  return tok;
}
export const audit = (env, actor, action, target, detail) =>
  env.DB.prepare("INSERT INTO audit (at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)").bind(now(), actor, action, target, detail || "").run();
export const validEmail = e => typeof e === "string" && e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
// what a member did (sign-in, sign-out, pages, companies, searches): shown to the admin only
export const logEvent = (env, userId, kind, page = "", item = "") =>
  env.DB.prepare("INSERT INTO activity (user_id, at, kind, page, item) VALUES (?, ?, ?, ?, ?)")
    .bind(userId, now(), kind, String(page).slice(0, 40), String(item).slice(0, 200)).run().catch(() => {});
