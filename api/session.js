import { HttpError, clearCookie, db, json, pinMatches, readJson, requireSameOrigin, route, sessionCookie } from "./_lib.js";

/** Sign in with the owner's PIN. */
export const POST = route(async (req) => {
  requireSameOrigin(req);
  const { pin } = (await readJson(req, 1000)) ?? {};
  const sql = await db();
  const ip = (req.headers.get("x-real-ip") || "unknown").slice(0, 64);
  // Record the try first, so many tries sent at once are all counted.
  const [{ id }] = await sql`INSERT INTO demo_live.sign_ins (ip) VALUES (${ip}) RETURNING id`;
  const [n] = await sql`SELECT count(*) FILTER (WHERE ip = ${ip})::int AS mine, count(*)::int AS everyone
    FROM demo_live.sign_ins WHERE NOT ok AND at > now() - interval '15 minutes'`;
  if (n.mine > 5 || n.everyone > 30) throw new HttpError(429, "Too many tries. Wait 15 minutes.");
  if (typeof pin !== "string" || !pinMatches(pin)) throw new HttpError(401, "That PIN is not right.");
  await sql`UPDATE demo_live.sign_ins SET ok = true WHERE id = ${id}`;
  return json(200, { ok: true }, { "Set-Cookie": sessionCookie() });
});

export const DELETE = route(async (req) => {
  requireSameOrigin(req);
  return json(200, { ok: true }, { "Set-Cookie": clearCookie() });
});
