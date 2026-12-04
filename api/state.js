import { HttpError, db, json, readJson, requireOwner, requireSameOrigin, route } from "./_lib.js";

const LISTS = ["applicants", "payments", "reversals", "alerts", "exports"];
const EMPTY = Object.fromEntries(LISTS.map((k) => [k, []]));

/** Same text for the same data, whatever order the database returns the keys in. */
const canon = (v) =>
  Array.isArray(v)
    ? `[${v.map(canon).join()}]`
    : v && typeof v === "object"
      ? `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ":" + canon(v[k])).join()}}`
      : JSON.stringify(v);

async function latest(sql) {
  const [row] = await sql`SELECT version, state FROM demo_live.states ORDER BY version DESC LIMIT 1`;
  return row ?? { version: 0, state: EMPTY };
}

function check(old, next) {
  const bad = (why) => {
    throw new HttpError(422, why);
  };
  if (!next || typeof next !== "object" || LISTS.some((k) => !Array.isArray(next[k]))) bad("Bad data.");
  // Payments and reversals can be added, never changed or removed.
  for (const list of ["payments", "reversals"]) {
    const byId = new Map(next[list].map((x) => [x?.id, canon(x)]));
    if (byId.size !== next[list].length) bad("Two records have the same id.");
    for (const x of old[list]) if (byId.get(x.id) !== canon(x)) bad("A saved payment cannot be changed.");
  }
  const people = new Set(next.applicants.map((a) => a?.id));
  if (people.size !== next.applicants.length) bad("Two applicants have the same id.");
  if (old.applicants.some((a) => !people.has(a.id))) bad("An applicant cannot be removed.");
  const owner = new Map();
  for (const p of next.payments) {
    if (!people.has(p.applicantId)) bad("A payment has no applicant.");
    if (!Number.isSafeInteger(p.amount) || p.amount <= 0) bad("A payment amount is not valid.");
    if (!/^(HO|CB)-\d{4}-\d{5}$/.test(p.receiptNo)) bad("A receipt number is not valid.");
    if ((owner.get(p.receiptNo) ?? p.applicantId) !== p.applicantId) bad("That receipt number is already used.");
    owner.set(p.receiptNo, p.applicantId);
  }
}

export const GET = route(async (req) => {
  requireOwner(req);
  return json(200, await latest(await db()));
});

export const PUT = route(async (req) => {
  requireSameOrigin(req);
  requireOwner(req);
  const body = await readJson(req, 2_000_000);
  const sql = await db();
  const now = await latest(sql);
  // The same save sent twice (the first answer was lost on the way back) counts as saved.
  if (now.version === body?.version + 1 && canon(now.state) === canon(body.state)) return json(200, { version: now.version });
  const conflict = () => new HttpError(409, "Someone saved from another window. Reload this page and enter it again.");
  if (now.version !== body?.version) throw conflict();
  check(now.state, body.state);
  const state = Object.fromEntries(LISTS.map((k) => [k, body.state[k]]));
  const version = now.version + 1;
  // The version is the primary key, so two saves at the same moment cannot both win.
  const done = await sql`INSERT INTO demo_live.states (version, state) VALUES (${version}, ${sql.json(state)})
    ON CONFLICT (version) DO NOTHING RETURNING version`;
  if (!done.length) throw conflict();
  return json(200, { version });
});
