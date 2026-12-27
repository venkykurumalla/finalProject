// Sends new tickets and logins to Netlify and fetches everyone else's.
// If the function is not available, everything still works inside this one browser.

let shared = false, syncing = false, syncAgain = false, waitUntil = 0;
const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

// Joins the shared list with the local one. Local entries stay while they are not sent yet,
// or when they belong to someone whose entries this person cannot see.
function combine(local, remote, sent) {
  const pending = new Set(local.filter((x) => x.unsent && sent.get(x.id) !== JSON.stringify(x)).map((x) => x.id));
  const ids = new Set(remote.map((x) => x.id));
  return [
    ...remote.map((x) => (pending.has(x.id) ? local.find((y) => y.id === x.id) : x)),
    ...local.filter((x) => !ids.has(x.id) && (pending.has(x.id) || !(user?.admin || x.uid === user?.id))),
  ].sort((a, b) => a.t - b.t);
}

async function sync() {
  const key = sessionStorage.getItem("key"), who = user;
  if (!who || !key || Date.now() < waitUntil) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  const mine = (x) => x.unsent && x.id && (who.admin && x.subject ? true : x.uid === who.id);
  const tickets = state.tickets.filter(mine), logins = state.logins.filter(mine), reset = state.resetShared === true;
  const sent = new Map([...tickets, ...logins].map((x) => [x.id, JSON.stringify(x)]));
  try {
    const res = await fetch("/api/shared", {
      method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid: who.id, key, tickets, logins, reset }), signal: AbortSignal.timeout(10000),
    });
    if (res.status === 404 || res.status === 405) waitUntil = Date.now() + 60000; // no function on this host
    if (!res.ok) throw new Error(res.status);
    const answer = await res.json();
    shared = true;
    pull();
    if (user === who) {
      const before = new Set(state.tickets.map((t) => t.id));
      state.tickets = combine(state.tickets, answer.tickets, sent);
      let last = Math.max(0, ...answer.tickets.map((t) => t.no));
      state.tickets.filter((t) => t.unsent && !answer.tickets.some((x) => x.id === t.id)).forEach((t) => { t.no = ++last; });
      if (who.admin) state.logins = combine(state.logins, answer.logins, sent);
      else state.logins.forEach((l) => { if (sent.get(l.id) === JSON.stringify(l)) delete l.unsent; });
      if (reset) state.resetShared = false;
      const fresh = answer.tickets.filter((t) => t.uid !== who.id && !t.done && !before.has(t.id)).at(-1);
      if (who.admin && fresh) toast(`New ${fresh.type.toLowerCase()} from ${fresh.by}: ${fresh.subject}`, true);
      save();
      render();
    }
  } catch { shared = false; }
  syncing = false;
  if (syncAgain) { syncAgain = false; sync(); }
}
