// Shares tickets and logins between devices. Everything else runs in the browser.
import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";

const PEOPLE = {
  "ADMIN": { name: "Admin", key: "07d1cc066b1b6c206086c427b6fc437e3c94a99a8aefa48bb53145592abb8dc9" },
  "23551A0467": { name: "Pawan", key: "e53a51174b4c93ae9b4ed1985aecb729ae7332461b7b7a5fa964f7b2dee7c3f7" },
  "23551A0484": { name: "Likitha", key: "4e0ecc9de561b7332e1670c87cf7685cb6b75b270f11aaa38c6ba4dabc598efd" },
  "23551A04A4": { name: "Ramana Reddy", key: "b81714e641176bc44117aa6beeea3b6eb7578bf91fc0f62b15c8e90ec29de31a" },
  "24555A0421": { name: "Dhana Lakshmi", key: "de6dd6adc8903513145d170680ddfc415a527d440fec2378f857193c62c69e4d" },
};
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const list = (value) => (Array.isArray(value) ? value.slice(0, 100) : []);
const valid = (x) => typeof x?.id === "string" && /^[\w-]{8,40}$/.test(x.id) && Number.isInteger(x.t) && x.t > 1.7e12 && x.t < Date.now() + 86400000;
// Every ticket and login is stored on its own, so two people never overwrite each other.
const keyOf = (kind, x) => `${kind}/${x.t}_${x.uid}_${x.id}`;

async function saveTicket(store, uid, t) {
  const admin = uid === "ADMIN";
  if (!valid(t) || !text(t.text, 200) || !Object.hasOwn(PEOPLE, t.uid) || (t.uid !== uid && !admin)) return;
  const ticket = {
    id: t.id, uid: t.uid, by: PEOPLE[t.uid].name, t: t.t, subject: text(t.subject, 40), text: text(t.text, 200),
    type: t.type === "Complaint" ? "Complaint" : "Ticket", priority: ["Low", "Medium", "High"].includes(t.priority) ? t.priority : "Medium",
    done: admin && t.done === true,
  };
  // Only the admin can change a ticket that is already saved.
  await store.setJSON(keyOf("tickets", ticket), ticket, admin ? {} : { onlyIfNew: true });
}

async function saveLogin(store, uid, l) {
  if (!valid(l) || l.uid !== uid) return;
  await store.setJSON(keyOf("logins", l), { id: l.id, uid, t: l.t, out: Number.isInteger(l.out) ? l.out : null });
}

export default async (req) => {
  if (req.method !== "POST") return Response.json({ error: "Not allowed" }, { status: 405 });
  const input = await req.json().catch(() => null), uid = input?.uid;
  if (!Object.hasOwn(PEOPLE, uid ?? "") || sha256(String(input.key)) !== PEOPLE[uid].key) return Response.json({ error: "Sign in again" }, { status: 401 });

  const admin = uid === "ADMIN", store = getStore({ name: "cold-chain", consistency: "strong" });
  const keys = async (kind) => (await store.list({ prefix: `${kind}/` })).blobs.map((b) => b.key).sort();
  const read = async (names) => (await Promise.all(names.map((k) => store.get(k, { type: "json" })))).filter(Boolean);

  if (admin && input.reset === true) await Promise.all((await keys("tickets")).map((k) => store.delete(k)));
  await Promise.all([...list(input.tickets).map((t) => saveTicket(store, uid, t)), ...list(input.logins).map((l) => saveLogin(store, uid, l))]);

  // Employees get only their own tickets. The admin gets the newest tickets and logins of everyone.
  const numbered = (await keys("tickets")).map((key, i) => ({ key, no: i + 1 })).filter((x) => admin || x.key.split("_")[1] === uid).slice(-200);
  const numbers = new Map(numbered.map((x) => [x.key, x.no]));
  const tickets = await read(numbered.map((x) => x.key));
  return Response.json({
    tickets: tickets.map((t) => ({ ...t, no: numbers.get(keyOf("tickets", t)) })),
    logins: admin ? await read((await keys("logins")).slice(-50)) : [],
  });
};

export const config = { path: "/api/shared" };
