import { json } from "../../fnlib/auth.js";
export const onRequestGet = ({ data }) => json({ user: data.user || null });
