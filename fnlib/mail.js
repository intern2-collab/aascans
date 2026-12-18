// Sends one plain-text email from the site owner's Gmail (SMTP over TLS, smtp.gmail.com:465), for sign-up / sign-in codes.
// Needs two secrets in Cloudflare Pages (Settings -> Variables and Secrets), never in this public code:
//   GMAIL_USER          the Gmail address the codes come from
//   GMAIL_APP_PASSWORD  a Google "App password" for that account (Google Account -> Security -> 2-Step Verification -> App passwords)
import { connect } from "cloudflare:sockets";

export const mailReady = env => !!(env.GMAIL_USER && env.GMAIL_APP_PASSWORD);

export async function sendMail(env, to, subject, text) {
  const user = String(env.GMAIL_USER || "").trim(), pass = String(env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  if (!user || !pass) throw new Error("email is not set up yet (GMAIL_USER / GMAIL_APP_PASSWORD)");
  if (/[\r\n<>]/.test(to) || /[\r\n]/.test(subject)) throw new Error("bad address");
  const sock = connect({ hostname: "smtp.gmail.com", port: 465 }, { secureTransport: "on", allowHalfOpen: false });
  const w = sock.writable.getWriter(), r = sock.readable.getReader();
  const enc = new TextEncoder(), dec = new TextDecoder();
  let buf = "";
  // one whole reply: "250-..." lines continue it, "250 ..." ends it
  const reply = async () => {
    for (;;) {
      const lines = buf.split("\r\n");
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) { buf = lines.slice(i + 1).join("\r\n"); return { code: +lines[i].slice(0, 3), text: lines.slice(0, i + 1).join(" ") }; }
      }
      const { value, done } = await r.read();
      if (done) throw new Error("the mail server closed the connection");
      buf += dec.decode(value, { stream: true });
    }
  };
  const step = async (line, ok, what) => {
    if (line != null) await w.write(enc.encode(line + "\r\n"));
    const x = await reply();
    if (!ok.includes(x.code)) throw new Error(`${what}: ${x.text.slice(0, 140)}`);
    return x;
  };
  try {
    await step(null, [220], "connect");
    await step("EHLO aascans.pages.dev", [250], "hello");
    await step("AUTH LOGIN", [334], "login");
    await step(btoa(user), [334], "login");
    await step(btoa(pass), [235], "Gmail refused the app password");
    await step(`MAIL FROM:<${user}>`, [250], "sender");
    await step(`RCPT TO:<${to}>`, [250, 251], "recipient");
    await step("DATA", [354], "data");
    const msg = [`From: AASCANS <${user}>`, `To: <${to}>`, `Subject: ${subject}`, `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${crypto.randomUUID()}@aascans.pages.dev>`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: 8bit", "", text.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..")].join("\r\n");
    await step(msg + "\r\n.", [250], "send");
    await step("QUIT", [221], "quit").catch(() => {});
  } finally {
    try { await sock.close(); } catch (e) { /* already closed */ }
  }
}
