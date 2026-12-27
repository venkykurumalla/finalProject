// Smart Cold Chain - data, sensors and ledger. The pages are drawn in ui.js.
// The ESP32 must answer GET http://<its address>/data with JSON such as
//   {"temperature": 12.4, "humidity": 88.1}
// and send the header  Access-Control-Allow-Origin: *

const EVERY = 3000;          // time between readings (ms)
const OFFLINE = 12000;       // no reading for this long = "No data"
const CHART_WINDOW = 180000; // charts show the last 3 minutes
const KEEP = 500;            // readings kept per batch
const STORE = "cold-chain-v4";


const STAGES = ["Registered", "In Cold Storage", "In Transit", "Delivered"];
const NEXT = ["Move to cold storage", "Dispatch", "Mark as delivered"];
const EVENTS = ["Batch registered", "Cold storage entry", "Product dispatched", "Product delivered"];
const METRICS = {
  temp: { name: "Temperature", unit: "°C", min: "tMin", max: "tMax" },
  hum: { name: "Humidity", unit: "%", min: "hMin", max: "hMax" },
};
// Example limits (min/max temperature, min/max humidity). Editable in the form.
const PRODUCTS = {
  Mangoes: [10, 14, 85, 95], Tomatoes: [10, 15, 85, 95], Potatoes: [4, 8, 85, 95],
  Apples: [1, 4, 88, 95], Bananas: [13, 16, 85, 95], Grapes: [0, 3, 88, 95], Oranges: [4, 8, 85, 95],
  Carrots: [0, 3, 90, 98], Papayas: [10, 13, 85, 95], Strawberries: [0, 3, 88, 95], Onions: [0, 4, 60, 75],
  Pomegranates: [5, 8, 88, 95],
  "Frozen peas": [-25, -18, 55, 80], "Frozen corn": [-25, -18, 55, 80], "Frozen spinach": [-25, -18, 55, 80],
};

const CITIES = ["Ahmedabad", "Bengaluru", "Chennai", "Delhi", "Guntur", "Hyderabad", "Jaipur", "Kakinada", "Kochi", "Kolkata",
  "Kurnool", "Mumbai", "Nagpur", "Nellore", "Pune", "Rajahmundry", "Shimla", "Tirupati", "Vijayawada", "Visakhapatnam", "Warangal"];
// Demonstration logins: only password hashes are kept here. A login that runs in the
// browser hides the pages but is not real security; that needs a server.
const USERS = [
  { id: "ADMIN", name: "Admin", admin: true, hash: "0276dfa8227eefbd2dd17ed38549ee227139f7b77fa9dd09fc2bb849a0dab7d3" },
  { id: "23551A0467", name: "Pawan", hash: "9862e872827bef851e2360f977c9ab523af09e4244227fd2d65f4024215b6416" },
  { id: "23551A0484", name: "Likitha", hash: "573f4c495c4b5f7fc67f74743097a41ebaadea4be907385968d55aaef1bd37e6" },
  { id: "23551A04A4", name: "Ramana Reddy", hash: "f872b8e623dce8aa66f64b09e1d794113366953c24582367c544f20f165c32b0" },
  { id: "24555A0421", name: "Dhana Lakshmi", hash: "1ad46eb8733dc1c8d4d85f702c51935b0ce5e1d3eb3dcc8338a36163f5fd1b02" },
];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const time = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dateTime = (t) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

let state, user = null, selected = null, hover = {}, checked = null, espBusy = false;

/* ---------- Blockchain (demonstration ledger) ---------- */

function sha256(text) {
  const primes = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
  const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) | 0;
  const K = primes.map((p) => frac(Math.cbrt(p)));
  const H = primes.slice(0, 8).map((p) => frac(Math.sqrt(p)));
  const rot = (x, n) => (x >>> n) | (x << (32 - n));

  const input = new TextEncoder().encode(text);
  const data = new Uint8Array(Math.ceil((input.length + 9) / 64) * 64);
  data.set(input);
  data[input.length] = 128;
  const view = new DataView(data.buffer);
  view.setUint32(data.length - 4, input.length * 8);

  for (let at = 0; at < data.length; at += 64) {
    const w = [];
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = view.getInt32(at + i * 4);
      else {
        const x = w[i - 15], y = w[i - 2];
        w[i] = (w[i - 16] + w[i - 7] + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10))) | 0;
      }
      const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) | 0; });
  }
  return H.map((v) => (v >>> 0).toString(16).padStart(8, "0")).join("");
}

const hashOf = (r) => sha256(JSON.stringify([r.no, r.t, r.batch, r.event, r.detail, r.by, r.prev]));

function record(batch, event, detail, t = Date.now(), by = user?.name ?? "Demo data") {
  const last = state.chain.at(-1);
  const r = { no: state.chain.length + 1, t, batch: batch.id, event, detail, by, prev: last ? last.hash : "0".repeat(64) };
  r.hash = hashOf(r);
  state.chain.push(r);
}

// Returns the numbers of records whose content or link no longer matches.
function brokenRecords() {
  return state.chain
    .filter((r, i) => r.hash !== hashOf(r) || r.prev !== (i ? state.chain[i - 1].hash : "0".repeat(64)))
    .map((r) => r.no);
}

/* ---------- Batches, readings and alerts ---------- */

// Employees see their own batches; the admin sees everyone's.
const visible = () => state.batches.filter((b) => user?.admin || b.owner === user?.id);
const current = () => visible().find((b) => b.id === selected) ?? visible().at(-1);
const memberName = (id) => USERS.find((u) => u.id === id)?.name ?? id;
const monitored = (b) => b.stage === 1 || b.stage === 2;
const lastReading = (b) => b.readings.at(-1);
const isOffline = (b) => monitored(b) && (!lastReading(b) || Date.now() - lastReading(b).t > OFFLINE);
const usesEsp = (b) => state.esp?.batch === b.id;
const openAlerts = (b) => state.alerts.filter((a) => a.batch === b.id && !a.end);
const outside = (b, key, v) => v < b[METRICS[key].min] || v > b[METRICS[key].max];

function nextId() {
  const used = state.batches.map((b) => +(b.id.match(/^CC-\d+-(\d+)$/)?.[1] ?? 0));
  return `CC-${new Date().getFullYear()}-${String(Math.max(0, ...used) + 1).padStart(3, "0")}`;
}

function addBatch(info, t = Date.now()) {
  const b = {
    ...info, id: info.id || nextId(), owner: info.owner ?? user.id,
    set: { temp: (info.tMin + info.tMax) / 2, hum: (info.hMin + info.hMax) / 2 }, drift: 0, trendFrom: 0, // simulated sensor
    stage: 0, times: [t], readings: [], total: 0, bad: 0,
  };
  state.batches.push(b);
  record(b, EVENTS[0], `${b.product}, ${b.qty} kg, ${b.from} to ${b.to}. Limits ${b.tMin} to ${b.tMax} °C, ${b.hMin} to ${b.hMax} %`, t);
  return b;
}

function advance(b, t = Date.now()) {
  if (b.stage > 2) return;
  b.stage++;
  b.times[b.stage] = t;
  if (b.stage === 3) openAlerts(b).forEach((a) => { a.end = t; });
  record(b, EVENTS[b.stage], ["", `Stored in ${b.storage}, ${b.from}`, `Left ${b.from} for ${b.to}`, `Received at ${b.to}`][b.stage], t);
}

function addReading(b, r) {
  b.readings.push(r);
  if (b.readings.length > KEEP) b.readings.shift();
  b.total++;
  if (outside(b, "temp", r.temp) || outside(b, "hum", r.hum)) b.bad++;

  for (const key in METRICS) {
    const m = METRICS[key], open = openAlerts(b).find((a) => a.key === key);
    if (!outside(b, key, r[key])) {
      // Ends only once clearly back inside, so a value hovering at the limit is one alert.
      const slack = (b[m.max] - b[m.min]) * 0.05;
      if (open && r[key] >= b[m.min] + slack && r[key] <= b[m.max] - slack) open.end = r.t;
    } else if (!open) {
      // One alert and one ledger record per violation, not one per reading.
      const type = `${m.name} too ${r[key] > b[m.max] ? "high" : "low"}`;
      const value = `${r[key].toFixed(1)} ${m.unit}`;
      state.alerts.push({ batch: b.id, key, type, value, safe: `${b[m.min]} to ${b[m.max]} ${m.unit}`, t: r.t, end: null });
      record(b, "Violation", `${type}: ${value} (safe ${b[m.min]} to ${b[m.max]} ${m.unit})`, r.t, "Sensor");
      if (Date.now() - r.t < OFFLINE) toast(`${b.id}: ${type} (${value})`);
    }
  }
}

/* ---------- Condition of a batch, with a forecast from its trend ---------- */

// Fits a straight line through recent readings. Returns the minutes until a limit
// is crossed, or null when there is no clear trend.
function forecast(b, key) {
  const last = lastReading(b);
  if (!last) return null;
  const data = b.readings.filter((r) => r.t > Math.max(b.trendFrom, last.t - KEEP * EVERY));
  if (data.length < 200) return null;
  const n = data.length, xs = data.map((r) => (r.t - last.t) / 60000), ys = data.map((r) => r[key]);
  const mx = xs.reduce((a, v) => a + v, 0) / n, my = ys.reduce((a, v) => a + v, 0) / n;
  let xx = 0, xy = 0, yy = 0;
  xs.forEach((x, i) => { xx += (x - mx) ** 2; xy += (x - mx) * (ys[i] - my); yy += (ys[i] - my) ** 2; });
  if (!xx || !yy || (xy * xy) / (xx * yy) < 0.5) return null;
  const slope = xy / xx, now = my - slope * mx;
  const limit = b[METRICS[key][slope > 0 ? "max" : "min"]];
  const minutes = (limit - now) / slope;
  return minutes >= 0 && minutes <= 30 ? { minutes: Math.max(1, Math.round(minutes)), limit } : null;
}

// level: normal, warning or critical
function condition(b) {
  if (isOffline(b)) return { level: "critical", title: "Sensor offline", text: `No data from ${b.product}` };
  const r = lastReading(b), breach = openAlerts(b)[0];
  if (breach) {
    const m = METRICS[breach.key];
    return { level: "critical", title: breach.type, text: `${b.product}: ${r[breach.key].toFixed(1)} ${m.unit}, safe range ${breach.safe}` };
  }
  for (const key in METRICS) {
    const f = forecast(b, key);
    if (f) return { level: "critical", title: "Predictive Alert",
      text: `${b.product} likely to breach ${METRICS[key].name.toLowerCase()} limit in ${f.minutes} min${f.minutes > 1 ? "s" : ""}. Immediate action required.` };
  }
  for (const key in METRICS) {
    const m = METRICS[key], near = (b[m.max] - b[m.min]) * 0.2;
    const side = r[key] > b[m.max] - near ? "upper" : r[key] < b[m.min] + near ? "lower" : null;
    if (side) return { level: "warning", title: `${m.name} close to limit`, text: `${b.product}: ${r[key].toFixed(1)} ${m.unit}, near the ${side} limit` };
  }
  return { level: "normal", title: "Normal", text: "" };
}

// Every active batch that needs attention, most serious first.
function notices() {
  const rank = (c) => (c.level === "warning" ? 2 : c.title === "Predictive Alert" ? 1 : 0);
  return visible().filter(monitored).map((b) => ({ b, ...condition(b) }))
    .filter((c) => c.level !== "normal").sort((x, y) => rank(x) - rank(y));
}

/* ---------- Sensors: simulated, or a real ESP32 over Wi-Fi ---------- */

function simulate(b, t = Date.now()) {
  const s = (state.sim[b.id] ??= { ...b.set, fault: null, left: 0 });
  if (b.drift) {
    b.set.temp += (b.drift * EVERY) / 60000;
    if (b.set.temp > b.tMax + 1.5) b.drift = 0;
  }
  const step = (key, target) => {
    const span = b[METRICS[key].max] - b[METRICS[key].min];
    s[key] += (target - s[key]) * 0.35 + (Math.random() - 0.5) * span * 0.025;
  };
  step("temp", s.fault === "temp" ? b.tMax + 4 : b.set.temp);
  step("hum", s.fault === "hum" ? b.hMin - 12 : b.set.hum);
  s.hum = Math.min(100, Math.max(0, s.hum));
  if (s.fault && --s.left <= 0) s.fault = null;
  addReading(b, { t, temp: +s.temp.toFixed(1), hum: +s.hum.toFixed(1) });
}

async function readEsp(b) {
  if (espBusy) return;
  espBusy = true;
  const esp = state.esp, id = b.id;
  try {
    const res = await fetch(esp.url, { cache: "no-store", signal: AbortSignal.timeout(2500) });
    const { temperature, humidity } = await res.json();
    const valid = res.ok && Number.isFinite(temperature) && Number.isFinite(humidity);
    pull();
    b = state.batches.find((x) => x.id === id); // another tab may have updated the data meanwhile
    if (valid && b && state.esp?.url === esp.url && usesEsp(b) && monitored(b)) {
      addReading(b, { t: Date.now(), temp: temperature, hum: humidity });
      save();
      render();
    }
  } catch { /* nothing is stored, so the page shows "No data" */ }
  espBusy = false;
}

function tick() {
  pull();
  for (const b of state.batches.filter(monitored)) {
    // With two tabs open, only one of them adds each reading.
    if (Date.now() - (lastReading(b)?.t ?? 0) < EVERY * 0.7) continue;
    usesEsp(b) ? readEsp(b) : simulate(b);
  }
  save();
  render();
}

/* ---------- Saving and demo data ---------- */

let savedText = null;
function save() {
  savedText = JSON.stringify(state);
  try { localStorage.setItem(STORE, savedText); } catch { /* private mode or full */ }
}

// Picks up what another tab has saved, so that one tab never overwrites the other.
function pull() {
  let text = null;
  try { text = localStorage.getItem(STORE); } catch { /* storage not available */ }
  if (!text || text === savedText) return;
  state = JSON.parse(text);
  savedText = text;
}

// Each employee has three products of their own.
// [product, kg, from, to, storage, temperature, humidity, power, efficiency, warming per minute]
// Power and efficiency are example values until the hardware measures them.
const DEMO = {
  "23551A0467": [
    ["Mangoes", 500, "Vijayawada", "Hyderabad", "Cold Room 1", 13, 90, "Generator", 76, 0.025],
    ["Apples", 250, "Shimla", "Delhi", "Cold Room 2", 2.5, 92, "Main", 94],
    ["Bananas", 420, "Guntur", "Chennai", "Cold Room 3", 15.6, 90, "Main", 89]],
  "23551A0484": [
    ["Tomatoes", 320, "Guntur", "Chennai", "Cold Room 4", 12.5, 89, "Main", 92],
    ["Potatoes", 800, "Kurnool", "Bengaluru", "Cold Room 5", 7.5, 91, "Backup", 84],
    ["Grapes", 180, "Nagpur", "Mumbai", "Cold Room 6", 1.4, 91, "Main", 95]],
  "23551A04A4": [
    ["Oranges", 600, "Nagpur", "Pune", "Cold Room 7", 7.4, 88, "Main", 87],
    ["Carrots", 350, "Bengaluru", "Kochi", "Cold Room 8", 1.6, 94, "Main", 96],
    ["Papayas", 280, "Rajahmundry", "Visakhapatnam", "Cold Room 9", 11.4, 89, "Main", 91]],
  "24555A0421": [
    ["Strawberries", 120, "Pune", "Hyderabad", "Cold Room 10", 2.1, 91, "Generator", 79, 0.02],
    ["Onions", 900, "Kurnool", "Chennai", "Cold Room 11", 2, 67, "Main", 93],
    ["Pomegranates", 240, "Ahmedabad", "Mumbai", "Cold Room 12", 6.4, 92, "Main", 90]],
};

function demoData() {
  const signedIn = user, logins = state?.logins ?? [];
  user = null; // demo records are not signed with a real name
  state = { batches: [], alerts: [], chain: [], tickets: [], notes: [], logins, sim: {}, support: state?.support ?? "", esp: null, tampered: null };
  checked = null;
  const now = Date.now();
  let hours = 6;
  for (const [owner, products] of Object.entries(DEMO)) {
    for (const [product, qty, from, to, storage, temp, hum, power, efficiency, drift = 0] of products) {
      const [tMin, tMax, hMin, hMax] = PRODUCTS[product];
      const b = addBatch({ owner, product, qty, from, to, storage, power, efficiency, tMin, tMax, hMin, hMax }, now - hours * 3600000);
      advance(b, now - (hours - 0.2) * 3600000);
      Object.assign(b, { set: { temp, hum }, drift });
      hours -= 0.4;
    }
  }
  for (const b of state.batches) for (let i = 400; i > 0; i--) simulate(b, now - i * EVERY);
  user = signedIn;
  state.resetShared = Boolean(signedIn); // the next sync clears the shared tickets too
}

/* ---------- Start: load saved data ---------- */

try { state = JSON.parse(localStorage.getItem(STORE)); } catch { /* use demo data */ }
if (!state?.batches?.length) demoData();
// Fill in fake readings for the time the page was closed. Real ESP32 gaps stay visible.
for (const b of state.batches.filter((x) => monitored(x) && !usesEsp(x))) {
  const now = Date.now();
  for (let t = Math.max((lastReading(b)?.t ?? b.times[b.stage]) + EVERY, now - 400 * EVERY); t < now; t += EVERY) simulate(b, t);
}
