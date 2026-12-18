import { json } from "../../fnlib/auth.js";
import { mailReady } from "../../fnlib/mail.js";
// who is signed in, and whether guests are limited (only once sign-up codes can be emailed)
export const onRequestGet = ({ data, env }) => json({ user: data.user || null, locks: mailReady(env) });
