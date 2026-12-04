// Shared by the API routes. Runs on the server only: the database password never reaches the browser.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import postgres from "postgres";

const COOKIE = "__Host-rfea";
const HOURS = 12;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function env() {
  const { DATABASE_URL, SESSION_SECRET, OWNER_PIN } = process.env;
  const bad = [];
  if (!DATABASE_URL) bad.push("DATABASE_URL");
  if (!SESSION_SECRET || SESSION_SECRET.length < 32) bad.push("SESSION_SECRET (32+ characters)");
  if (!/^\d{6,12}$/.test(OWNER_PIN || "")) bad.push("OWNER_PIN (6 to 12 digits)");
  if (bad.length) {
    console.error("Missing or invalid settings: " + bad.join(", "));
    throw new HttpError(500, "The system is not set up yet. Check the Vercel settings.");
  }
  return { DATABASE_URL, SESSION_SECRET, OWNER_PIN };
}

let sql;
let ready;
/** Everything lives in its own schema, "demo_live", so other tables in the database are never touched. */
export async function db() {
  const e = env();
  sql ??= postgres(e.DATABASE_URL, {
    ssl: process.env.DATABASE_SSL === "disable" ? false : "require",
    max: 1,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
    onnotice: () => {},
  });
  ready ??= (async () => {
    await sql`CREATE SCHEMA IF NOT EXISTS demo_live`;
    // One row per save. Old versions are kept, so nothing is ever overwritten.
    await sql`CREATE TABLE IF NOT EXISTS demo_live.states (
      version integer PRIMARY KEY, state jsonb NOT NULL, saved_at timestamptz NOT NULL DEFAULT now())`;
    await sql`CREATE TABLE IF NOT EXISTS demo_live.sign_ins (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
      ip text NOT NULL, ok boolean NOT NULL DEFAULT false)`;
  })().catch((err) => {
    ready = undefined;
    throw err;
  });
  await ready;
  return sql;
}

const digest = (s) => createHash("sha256").update(String(s)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));
export const pinMatches = (pin) => same(pin, env().OWNER_PIN);

function sign(exp) {
  const e = env();
  // The PIN is part of the key: changing it in Vercel signs everyone out.
  return createHmac("sha256", e.SESSION_SECRET + "|" + e.OWNER_PIN).update("owner." + exp).digest("base64url");
}
export function sessionCookie() {
  const exp = Date.now() + HOURS * 3600e3;
  return `${COOKIE}=${exp}.${sign(exp)}; Path=/; Max-Age=${HOURS * 3600}; HttpOnly; Secure; SameSite=Strict`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

export function requireOwner(req) {
  const raw = (req.headers.get("cookie") || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="));
  const [exp, mac] = (raw ? raw.slice(COOKIE.length + 1) : "").split(".");
  if (!exp || !mac || !(Number(exp) > Date.now()) || !same(mac, sign(exp))) throw new HttpError(401, "Please sign in.");
}

/** Only our own pages may change anything. */
export function requireSameOrigin(req) {
  let host = "";
  try {
    host = new URL(req.headers.get("origin")).host;
  } catch {}
  if (!host || host !== req.headers.get("host")) throw new HttpError(403, "Not allowed.");
}

export async function readJson(req, max) {
  const text = await req.text();
  if (text.length > max) throw new HttpError(413, "Too much data.");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Bad request.");
  }
}

export const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

export const route = (fn) => async (req) => {
  try {
    return await fn(req);
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error(err?.code || "", err?.message || err);
    return json(500, { error: "The database could not be reached. Try again." });
  }
};
