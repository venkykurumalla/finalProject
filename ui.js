// Smart Cold Chain - login, menu and the pages.

const PAGES = {
  admin: ["Admin Dashboard", "Members, tickets, complaints and login activity", drawAdmin],
  dashboard: ["Dashboard Overview", "Real-time monitoring of your products", drawDashboard],
  live: ["Live Monitoring", "Temperature and humidity from the sensors", drawLive],
  batches: ["Batch Management", "Register, store, dispatch and deliver batches", drawBatches],
  alerts: ["Alerts and Notifications", "Readings outside the safe limits", drawAlerts],
  maintenance: ["Tickets", "Tickets, complaints and notes", drawMaintenance],
  blockchain: ["Blockchain Records", "Supply chain events that cannot be changed unnoticed", drawBlockchain],
  settings: ["Settings", "Safe limits, sensor connection and system information", drawSettings],
};
let page = "dashboard", shown = null;

/* ---------- Helpers ---------- */

// Only touches the page when something changed, and keeps keyboard focus.
function put(id, html) {
  const el = $(id);
  if (el.shown === html) return;
  const focused = el.contains(document.activeElement) && document.activeElement.dataset.key;
  el.innerHTML = el.shown = html;
  if (focused) el.querySelector(`[data-key="${focused}"]`)?.focus();
}

const calm = matchMedia("(prefers-reduced-motion: reduce)");
function animate(el, frames, duration, delay = 0) {
  if (el && !calm.matches) el.animate(frames, { duration, delay, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" });
}

// Rolls a number to its new value.
function countTo(el, value, key) {
  cancelAnimationFrame(el.frame);
  const from = el.now, start = performance.now();
  if (value === null || from == null || el.batch !== key || calm.matches || document.hidden) {
    el.now = value;
    el.textContent = value === null ? "–" : value.toFixed(1);
  } else if (from !== value) {
    const step = (t) => {
      const p = Math.min(1, Math.max(0, (t - start) / 600));
      el.now = p < 1 ? from + (value - from) * (1 - (1 - p) ** 3) : value;
      el.textContent = el.now.toFixed(1);
      if (p < 1) el.frame = requestAnimationFrame(step);
    };
    el.frame = requestAnimationFrame(step);
  }
  el.batch = key;
}

// Slides a highlight behind the chosen button.
function moveMarker(marker, target) {
  if (target) Object.assign(marker.style, {
    width: `${target.offsetWidth}px`, height: `${target.offsetHeight}px`,
    transform: `translate(${target.offsetLeft}px, ${target.offsetTop}px)`,
  });
}

const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const pill = (text, tone = "") => `<span class="pill ${tone}">${text}</span>`;

function status(b) {
  if (b.stage === 0) return ["Not started", ""];
  if (b.stage === 3) return [b.bad ? "Had violations" : "No violations", ""];
  return { normal: ["Normal", "ok"], warning: ["Warning", "warn"], critical: ["Critical", "bad"] }[condition(b).level];
}

// Fills a batch picker and returns the batch to show.
function pickBatch(id, list) {
  const b = list.find((x) => x.id === selected) ?? list.find(monitored) ?? list.at(-1) ?? null;
  put(id, list.map((x) => `<option value="${x.id}">${x.id} ${esc(x.product)} (${STAGES[x.stage]})</option>`).join(""));
  $(id).value = b?.id ?? "";
  return b;
}

/* ---------- Pages ---------- */

function render() {
  if (!user) return;
  const alerts = notices().length;
  put("navCount", alerts ? `<span class="count" aria-label="${alerts} active">${alerts}</span>` : "");
  PAGES[page][2]();
}

function openPage() {
  if (!user) return;
  const next = location.hash.slice(1);
  const home = user.admin ? "admin" : "dashboard";
  page = PAGES[next] && !["admin", "dashboard"].includes(next) ? next : home;
  document.body.classList.remove("menu-open");
  document.querySelectorAll("[data-page]").forEach((x) => { x.hidden = x.dataset.page !== page; });
  document.querySelectorAll("nav a").forEach((x) => {
    x.hash === `#${page}` ? x.setAttribute("aria-current", "page") : x.removeAttribute("aria-current");
  });
  $("title").textContent = PAGES[page][0];
  $("subtitle").textContent = PAGES[page][1];
  document.title = `${PAGES[page][0]} - Smart Cold Chain`;
  hover = {};
  if (page === "settings") fillSettings();
  render();
  moveMarker($("navMarker"), document.querySelector("nav a[aria-current]"));
  scrollTo(0, 0);
  animate($("content"), [{ opacity: 0, transform: "translateY(10px)" }, {}], 350);
}

const ago = (t) => {
  const min = Math.floor((Date.now() - t) / 60000);
  return min < 1 ? "Just now" : min < 60 ? `${min} min${min > 1 ? "s" : ""} ago` : dateTime(t);
};

function drawKpis(id, list) {
  put(id, list.map(([name, i, value, note, tone = ""]) => `<div class="card kpi"><div class="row"><h3>${name}</h3>${icon(i)}</div>
    <b class="${tone}">${value}</b><p>${note}</p></div>`).join(""));
}

const reading = (b, key) => (!lastReading(b) || isOffline(b) ? "–" : `${lastReading(b)[key].toFixed(1)}${METRICS[key].unit}`);

function drawDashboard() {
  const list = notices(), top = list.find((n) => n.level === "critical");
  put("banner", top ? `<div class="banner">${icon("alert")}<div><b>${top.title}</b><p>${esc(top.text)}</p></div>
    <button class="danger" data-act="action" data-batch="${top.b.id}" data-key="act">Take Action</button></div>` : "");

  const products = visible().filter((b) => b.stage < 3), active = products.filter(monitored);
  const critical = list.filter((n) => n.level === "critical").length;
  drawKpis("kpis", [
    ["My Products", "box", products.length, "Monitored products"],
    ["Products Status", "trend", `${active.length - list.length}/${products.length}`, "Running stable"],
    ["Active Alerts", "alert", list.length, `${critical} critical, ${list.length - critical} warning`],
    ["Power Status", "bolt", "Live", `${products.filter((b) => b.power === "Main").length} on main grid`, "live"],
  ]);

  put("cards", products.map((b) => {
    const [text, tone] = status(b), level = b.stage ? condition(b).level : "none", acked = b.ack?.level === level;
    const known = b.power && !usesEsp(b);
    const metric = (key, i) => `<div class="mini ${key}">${icon(i)}<div><b>${reading(b, key)}</b><span>${METRICS[key].name}</span></div></div>`;
    const button = (act, name, off = false) => `<button class="outline" data-act="${act}" data-batch="${b.id}" data-key="${act}${b.id}" ${off ? "disabled" : ""}>${name}</button>`;
    return `<article class="card unit ${tone}">
      <div class="row top"><div><h2>${esc(b.product)}</h2><p>${b.id}</p></div><span class="tag ${tone}">${text}</span></div>
      <div class="minis">${metric("temp", "temp")}${metric("hum", "drop")}</div>
      <div class="strip"><span>${icon("bolt")}Power</span><span class="source">${known ? b.power : "Not measured"}</span></div>
      <div><div class="row small"><span>Efficiency</span><b>${known ? `${b.efficiency}%` : "–"}</b></div>
      <div class="bar"><i style="width:${known ? b.efficiency : 0}%"></i></div></div>
      <p class="stamp">Safe range ${b.tMin} to ${b.tMax} °C${lastReading(b) ? ` · Last updated ${ago(lastReading(b).t)}` : ""}</p>
      <div class="actions">${button("ack", acked ? "Acknowledged" : "Acknowledge", acked || level === "normal" || level === "none")}
        ${button("ticket", "Create Ticket")}${button("note", "Add Note")}</div>
    </article>`;
  }).join("") || `<div class="card empty">No active products. Register a batch in Batches.</div>`);

  put("recent", ownRecords().slice(-4).reverse().map((r) => `<div class="item row"><div><b>${r.event}</b>
    <small>${r.batch} · ${esc(r.detail)}</small></div><small>${dateTime(r.t)}</small></div>`).join(""));
}

const ownRecords = () => {
  const ids = new Set(visible().map((b) => b.id));
  return state.chain.filter((r) => ids.has(r.batch));
};
const ownPosts = (list) => list.filter((x) => user.admin || x.uid === user.id);

const ticketTable = (list) => (list.length ? `<table><tr><th>No.</th><th>Type</th><th>Raised by</th><th>Product</th><th>Issue</th><th>Priority</th><th>Time</th><th>Status</th></tr>
  ${[...list].reverse().map((t) => `<tr><td>#${t.no}</td><td>${t.type}</td><td>${esc(t.by)}<small>${t.uid}</small></td><td>${esc(t.subject)}</td>
    <td class="wide">${esc(t.text)}</td><td>${pill(t.priority, t.priority === "High" ? "bad" : "")}</td><td>${dateTime(t.t)}</td>
    <td>${t.done ? pill("✓ Done", "ok") : user.admin ? `<button class="outline" data-done="${t.no}" data-key="d${t.no}">Mark as done</button>` : pill("Open", "warn")}</td></tr>`).join("")}</table>`
  : `<p class="empty">No tickets or complaints yet</p>`);

function drawMaintenance() {
  put("tickets", ticketTable(ownPosts(state.tickets)));
  put("notes", [...ownPosts(state.notes)].reverse().map((n) => `<div class="item"><b>${esc(n.subject)}</b><p>${esc(n.text)}</p>
    <small>${esc(n.by)} · ${dateTime(n.t)}</small></div>`).join("") || `<p class="empty">No notes yet</p>`);
}

function drawAdmin() {
  const members = USERS.filter((u) => !u.admin), list = notices(), open = state.tickets.filter((t) => !t.done);
  const critical = list.filter((n) => n.level === "critical").length;
  const today = state.logins.filter((l) => new Date(l.t).toDateString() === new Date().toDateString()).length;
  drawKpis("adminKpis", [
    ["Members", "users", members.length, `${visible().filter(monitored).length} products monitored`],
    ["Open Tickets", "wrench", open.length, `Complaints: ${open.filter((t) => t.type === "Complaint").length}`, open.length ? "bad" : ""],
    ["Active Alerts", "alert", list.length, `${critical} critical, ${list.length - critical} warning`],
    ["Logins Today", "activity", today, `${state.logins.length} in total`],
  ]);

  put("members", members.map((u) => {
    const last = state.logins.filter((l) => l.uid === u.id).at(-1), raised = state.tickets.filter((t) => t.uid === u.id);
    return `<article class="card member"><div class="row"><div class="who"><span class="face">${u.name[0]}</span><div><h2>${u.name}</h2><small>${u.id}</small></div></div>
        ${last && !last.out ? pill("Signed in", "ok") : pill("Signed out")}</div>
      <table><tr><th>Product</th><th>Temp</th><th>Humidity</th><th>Status</th></tr>
        ${visible().filter((b) => b.owner === u.id && b.stage < 3).map((b) => `<tr><td>${esc(b.product)}</td><td>${reading(b, "temp")}</td><td>${reading(b, "hum")}</td><td>${pill(...status(b))}</td></tr>`).join("")}</table>
      <p class="stamp">${raised.length} ticket${raised.length === 1 ? "" : "s"} raised, ${raised.filter((t) => !t.done).length} open · Last login ${last ? dateTime(last.t) : "never"}</p></article>`;
  }).join(""));

  put("adminTickets", ticketTable(state.tickets));
  put("logins", state.logins.length ? `<table><tr><th>Name</th><th>ID</th><th>Login type</th><th>Signed in</th><th>Signed out</th></tr>
    ${state.logins.slice(-50).reverse().map((l) => `<tr><td>${memberName(l.uid)}</td><td>${l.uid}</td><td>${l.uid === "ADMIN" ? "Admin" : "Employee"}</td>
      <td>${dateTime(l.t)}</td><td>${l.out ? dateTime(l.out) : pill("Signed in", "ok")}</td></tr>`).join("")}</table>` : `<p class="empty">No logins yet</p>`);
}

function drawLive() {
  const b = shown = pickBatch("liveBatch", visible().filter((x) => x.stage));
  $("liveBody").hidden = !b;
  $("liveEmpty").hidden = Boolean(b);
  if (!b) return;
  const source = usesEsp(b) ? (isOffline(b) ? "ESP32 not responding" : "ESP32 sensor") : "Simulated sensor";
  put("liveSource", pill(b.stage === 3 ? "Monitoring ended" : source, usesEsp(b) && isOffline(b) ? "bad" : ""));
  for (const key in METRICS) drawMetric(b, key);
  document.querySelectorAll("[data-fault]").forEach((x) => { x.hidden = !monitored(b) || usesEsp(b); });
  put("history", b.readings.length ? `<table><tr><th>Time</th><th>Temperature</th><th>Humidity</th><th>Status</th></tr>
    ${b.readings.slice(-100).reverse().map((r) => {
      const bad = outside(b, "temp", r.temp) || outside(b, "hum", r.hum);
      return `<tr><td>${time(r.t)}</td><td>${r.temp.toFixed(1)} °C</td><td>${r.hum.toFixed(1)} %</td>
        <td class="${bad ? "bad" : ""}">${bad ? "▲ Outside limits" : "Safe"}</td></tr>`;
    }).join("")}</table>` : `<p class="empty">Waiting for readings</p>`);
}

function drawBatches() {
  const b = current();
  $("openBatch").hidden = Boolean(user.admin);
  document.querySelector(".hero").hidden = !b;
  if (!b) return put("batchTable", `<p class="empty">No batches yet</p>`);
  put("head", `<div class="row"><div><h2>${esc(b.product)} <span>${b.id}</span></h2>
      <p>${esc(b.from)} → ${esc(b.to)}, ${b.qty} kg</p>
      <p class="soft">${user.admin ? `${esc(memberName(b.owner))} · ` : ""}${esc(b.storage)} · Limits ${b.tMin} to ${b.tMax} °C, ${b.hMin} to ${b.hMax} %</p></div>
      ${b.stage < 3 ? `<button class="ice" data-advance="${b.id}" data-key="advance">${NEXT[b.stage]}</button>` : ""}</div>`);
  $("progress").style.transform = `scaleX(${b.stage / 3})`;
  STAGES.forEach((s, i) => {
    const li = $("steps").children[i] ?? $("steps").appendChild(document.createElement("li"));
    li.className = i <= b.stage ? "done" : "";
    i === b.stage ? li.setAttribute("aria-current", "step") : li.removeAttribute("aria-current");
    const html = `<b>${s}</b><small>${b.times[i] ? dateTime(b.times[i]) : "Pending"}</small>`;
    if (li.shown !== html) li.innerHTML = li.shown = html;
  });

  const find = $("search").value.trim().toLowerCase(), stage = $("stageFilter").value;
  const rows = visible().filter((x) => (stage === "" || x.stage === +stage)
    && [x.id, x.product, x.from, x.to, x.storage, memberName(x.owner)].join(" ").toLowerCase().includes(find)).reverse();
  put("batchTable", rows.length ? `<table><tr><th>Batch</th><th>Route</th><th>Quantity</th><th>Storage unit</th>${user.admin ? "<th>Member</th>" : ""}<th>Stage</th><th>Condition</th></tr>
    ${rows.map((x) => `<tr class="${x === b ? "chosen" : ""}" data-batch="${x.id}">
      <td><button class="link" data-batch="${x.id}" data-key="r${x.id}">${esc(x.product)}</button><small>${x.id}</small></td>
      <td>${esc(x.from)} → ${esc(x.to)}</td><td>${x.qty} kg</td><td>${esc(x.storage)}</td>${user.admin ? `<td>${esc(memberName(x.owner))}</td>` : ""}
      <td>${STAGES[x.stage]}</td><td>${pill(...status(x))}</td></tr>`).join("")}</table>` : `<p class="empty">No batches match</p>`);
}

function drawAlerts() {
  put("noticeList", notices().map((n) => `<div class="item row"><div class="alert-text ${n.level === "critical" ? "bad" : "warn"}">${icon("alert")}<div><b>${n.title}</b>
    <small>${esc(n.text)}</small><small>${user.admin ? `${esc(memberName(n.b.owner))} · ` : ""}${n.b.id}${n.b.ack?.level === n.level ? ` · Acknowledged by ${esc(n.b.ack.by)}` : ""}</small></div></div>
    <div class="actions">${pill(...status(n.b))}<button class="outline" data-act="action" data-batch="${n.b.id}" data-key="n${n.b.id}">Take Action</button></div></div>`).join("")
    || `<p class="empty">Everything is within limits</p>`);
  const filter = $("alertFilter").value;
  const list = state.alerts.map((a, i) => [a, i]).filter(([a]) => visible().some((b) => b.id === a.batch)).filter(([a]) => !filter || (filter === "active") === !a.end).reverse();
  put("alertList", list.map(([a, i]) => {
    const b = visible().find((x) => x.id === a.batch);
    return `<div class="item row"><div class="alert-text ${a.end ? "" : "bad"}">${icon(a.key === "temp" ? "temp" : "drop")}<div><b>${a.type}</b>
      <small>${esc(b.product)} · ${a.batch} · reading ${a.value}, safe ${a.safe}</small>
      <small>${dateTime(a.t)}${a.end ? ` to ${dateTime(a.end)}` : ""}${a.ack ? ` · Acknowledged by ${esc(a.ack)}` : ""}</small></div></div>
      <div class="actions">${a.end ? pill("✓ Ended", "ok") : pill("▲ Active", "bad")}
      ${a.ack ? "" : `<button class="outline" data-ack="${i}" data-key="a${i}">Acknowledge</button>`}</div></div>`;
  }).join("") || `<p class="empty">No ${filter} alerts</p>`);
}

function drawBlockchain() {
  const batch = $("chainBatch").value, event = $("chainEvent").value;
  const options = (id, first, list) => {
    const keep = $(id).value;
    put(id, `<option value="">${first}</option>${list.map((x) => `<option>${x}</option>`).join("")}`);
    $(id).value = list.includes(keep) ? keep : "";
  };
  options("chainBatch", "All batches", visible().map((b) => b.id));
  options("chainEvent", "All events", [...new Set(ownRecords().map((r) => r.event))]);
  const list = ownRecords().filter((r) => (!batch || r.batch === batch) && (!event || r.event === event)).reverse();
  put("chain", list.length ? `<table><tr><th>Block</th><th>Event</th><th>Batch</th><th>Timestamp</th><th>Recorded by</th><th>Transaction hash</th></tr>
    ${list.map((r) => `<tr class="${checked?.includes(r.no) ? "broken" : ""}"><td>#${r.no}</td><td class="wide"><b>${r.event}</b><small>${esc(r.detail)}</small></td>
      <td>${r.batch}</td><td>${dateTime(r.t)}</td><td>${esc(r.by)}</td><td><code title="0x${r.hash}">0x${r.hash.slice(0, 10)}…${r.hash.slice(-6)}</code></td></tr>`).join("")}</table>`
    : `<p class="empty">No records match</p>`);
  $("tamper").textContent = state.tampered ? "Undo tampering" : "Tamper demo";
  put("verifyResult", !checked ? '<span class="muted">Check that no record was changed</span>' : checked.length
    ? `<span class="bad">▲ Block #${checked.join(", #")} was changed after it was saved</span>`
    : `<span class="ok">✓ All ${state.chain.length} records are unchanged</span>`);
}

function drawSettings() {
  const b = state.esp && visible().find((x) => x.id === state.esp.batch);
  put("sensorState", !b ? pill("Simulated sensors") : b.stage === 0 ? pill("Starts in cold storage")
    : b.stage === 3 ? pill("Batch delivered") : isOffline(b) ? pill("Not responding", "bad") : pill("✓ Connected", "ok"));
  $("disconnect").hidden = !state.esp;
  $("reset").hidden = $("supportForm").hidden = !user.admin;
  put("info", [
    ["Signed in as", `${esc(user.name)} (${user.id})`], ["Sensor source", state.esp ? esc(state.esp.url) : "Simulated"],
    ["Reading interval", `${EVERY / 1000} seconds`], ["Batches", visible().length],
    ["Blockchain records", state.chain.length], ["Ledger", "Demonstration, SHA-256 linked"], ["Tickets and logins", shared ? "Shared between devices" : "This browser only"],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join(""));
}

const chartData = (b) => b.readings.filter((r) => r.t >= (lastReading(b)?.t ?? 0) - CHART_WINDOW);

function drawMetric(b, key) {
  const m = METRICS[key], r = lastReading(b), lo = b[m.min], hi = b[m.max];
  const live = r && !isOffline(b), bad = live && outside(b, key, r[key]);
  const status = b.stage === 0 ? "Not started" : !live ? "No data" : b.stage === 3 ? "Final reading" : bad ? "▲ Outside limits" : "✓ Safe";
  const tone = bad || status === "No data" ? "bad" : status === "✓ Safe" ? "ok" : "";
  $(key + "Status").textContent = status;
  $(key + "Status").className = `pill ${tone}`;
  $(key + "Card").classList.toggle("alarm", Boolean(bad && b.stage < 3));
  $(key + "Range").textContent = `Safe range ${lo} to ${hi} ${m.unit}`;
  countTo($(key + "Value"), live ? r[key] : null, b.id);

  const box = $(key + "Chart"), data = chartData(b);
  box.setAttribute("aria-label", `${m.name} over the last 3 minutes. Use the arrow keys to read values.`);
  if (data.length < 2) {
    box.last = null;
    return put(key + "Chart", `<p class="empty">${b.stage ? "Waiting for readings" : "Monitoring starts in cold storage"}</p>`);
  }

  const W = box.clientWidth || 400, H = 160, L = 34, R = W - 10, T = 26, B = H - 22;
  const values = data.map((d) => d[key]);
  const pad = (hi - lo) * 0.25, y0 = Math.min(lo, ...values) - pad, y1 = Math.max(hi, ...values) + pad;
  const t0 = data[0].t, t1 = data.at(-1).t;
  const x = (t) => L + ((t - t0) / (t1 - t0)) * (R - L);
  const y = (v) => B - ((v - y0) / (y1 - y0)) * (B - T);
  // A gap in the readings is left as a gap in the line.
  const path = data.map((d, i) => `${i && d.t - data[i - 1].t < OFFLINE ? "L" : "M"}${x(d.t).toFixed(1)} ${y(d[key]).toFixed(1)}`).join("");
  const dot = (d) => `<circle cx="${x(d.t)}" cy="${y(d[key])}" r="4" fill="${outside(b, key, d[key]) ? "var(--bad)" : "var(--line-color)"}" stroke="#fff" stroke-width="2"/>`;
  const at = data.find((d) => d.t === hover[key]);

  put(key + "Chart", `<svg viewBox="0 0 ${W} ${H}">
    <rect x="${L}" y="${y(hi)}" width="${R - L}" height="${y(lo) - y(hi)}" rx="4" fill="var(--safe-band)"/>
    ${[lo, hi].map((v) => `<line x1="${L}" x2="${R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--safe-line)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("")}
    ${at ? `<line x1="${x(at.t)}" x2="${x(at.t)}" y1="${T}" y2="${B}" stroke="#8b9994"/>` : ""}
    <clipPath id="${key}Clip"><rect x="${L}" y="0" width="${R - L + 8}" height="${H}"/></clipPath>
    <g clip-path="url(#${key}Clip)"><g class="moving"><path d="${path}" fill="none" stroke="var(--line-color)" stroke-width="2" stroke-linejoin="round"/>
    ${dot(at ?? data.at(-1))}</g></g>
    <text x="${L}" y="${H - 4}">${time(t0)}</text><text x="${R}" y="${H - 4}" text-anchor="end">${time(t1)}</text>
  </svg>${at ? `<div class="tip" style="left:${Math.min(W - 75, Math.max(75, x(at.t)))}px"><b>${at[key].toFixed(1)} ${m.unit}</b> ${time(at.t)}</div>` : ""}`);

  // A new reading glides in from the right.
  const before = data.at(-2).t;
  if (box.last === `${b.id}${before}`) {
    animate(box.querySelector(".moving"), [{ transform: `translateX(${x(t1) - x(before)}px)` }, { transform: "none" }], 700);
  }
  box.last = `${b.id}${t1}`;
}

let toastTimer;
function toast(text, good = false) {
  if (!user) return;
  $("toast").textContent = text;
  $("toast").classList.toggle("fine", good);
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 5000);
}

/* ---------- Login ---------- */

function signIn(found) {
  user = found;
  $("toast").classList.remove("show");
  $("login").hidden = Boolean(user);
  $("app").hidden = !user;
  if (!user) {
    moveMarker($("roleMarker"), $("roles").querySelector("[aria-pressed=true]"));
    document.title = "Sign in - Smart Cold Chain";
    return $("loginForm").elements.id.focus();
  }
  document.querySelectorAll("[data-role]").forEach((x) => { x.hidden = (x.dataset.role === "admin") !== Boolean(user.admin); });
  selected = null;
  $("userName").textContent = user.name;
  $("userId").textContent = user.admin ? "Administrator" : user.id;
  $("avatar").textContent = user.name[0];
  openPage();
}

$("loginForm").onsubmit = (e) => {
  e.preventDefault();
  const f = e.target.elements, id = f.id.value.trim().toUpperCase();
  const found = USERS.find((u) => u.id === id && u.hash === sha256(`${id}:${f.password.value}`));
  const key = sha256(`sync:${id}:${f.password.value}`);
  f.password.value = "";
  const wrongRole = found && Boolean(found.admin) !== (role === "admin");
  showError(e.target, wrongRole ? `Choose ${found.admin ? "Admin" : "Employee"} login for this account.` : found ? "" : "The ID or password is not correct.");
  if (!found || wrongRole) {
    f.password.focus();
    return animate(e.target, [{ transform: "translateX(-8px)" }, { transform: "translateX(8px)" }, { transform: "none" }], 300);
  }
  sessionStorage.setItem("user", found.id);
  sessionStorage.setItem("key", key);
  state.logins.push({ id: newId(), uid: found.id, t: Date.now(), out: null, unsent: true });
  save();
  signIn(found);
  sync();
};
$("showPassword").onclick = (e) => {
  const input = $("loginForm").elements.password, show = input.type === "password";
  input.type = show ? "text" : "password";
  e.target.textContent = show ? "Hide" : "Show";
};
let role = "employee";
function chooseRole(button) {
  role = button.dataset.login;
  $("roles").querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === button));
  $("idLabel").textContent = role === "admin" ? "Admin username" : "Employee ID";
  $("loginTitle").textContent = role === "admin" ? "Admin login" : "Employee login";
  showError($("loginForm"), "");
  $("loginForm").reset();
  moveMarker($("roleMarker"), button);
}
$("roles").onclick = (e) => { const button = e.target.closest("[data-login]"); if (button) chooseRole(button); };
$("logout").onclick = () => {
  state.logins.filter((l) => l.uid === user.id && !l.out).forEach((l) => { l.out = Date.now(); l.unsent = true; });
  save();
  sync();
  sessionStorage.removeItem("user");
  sessionStorage.removeItem("key");
  history.replaceState(null, "", location.pathname + location.search);
  signIn(null);
};

/* ---------- Buttons and forms ---------- */

const showError = (form, text) => { form.querySelector(".error").textContent = text; };
const update = () => { save(); render(); };
const formData = (form) => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.trim()]));
function readLimits(info) {
  for (const k of ["tMin", "tMax", "hMin", "hMax"]) info[k] = +info[k];
  return info.tMin < info.tMax && info.hMin < info.hMax;
}

$("content").onclick = (e) => {
  const task = e.target.closest("[data-act]"), done = e.target.closest("[data-done]")?.dataset.done;
  if (task) return startTask(task.dataset);
  if (done) {
    Object.assign(state.tickets.find((t) => t.no === +done), { done: true, unsent: true });
    update();
    return sync();
  }
  const get = (name) => e.target.closest(`[data-${name}]`)?.dataset[name];
  const id = get("advance"), fault = get("fault"), ack = get("ack"), go = get("go"), batch = get("batch");
  if (id) {
    const b = visible().find((x) => x.id === id);
    advance(b);
    if (monitored(b) && !usesEsp(b)) simulate(b);
    checked = null;
  } else if (fault) {
    if (!state.sim[shown.id]) simulate(shown);
    Object.assign(state.sim[shown.id], { fault, left: 8 });
    simulate(shown);
  } else if (ack) {
    state.alerts[ack].ack = user.name;
  } else if (batch) {
    selected = batch;
    if (go) location.hash = go;
  } else return;
  update();
};
// Acknowledge, Create Ticket, Add Note and Take Action
const TASKS = {
  ticket: ["Create ticket", "What is the problem?", "Send to admin"],
  note: ["Add note", "Note", "Save note"],
  action: ["Take action", "What did you do?", "Save action"],
};
const taskForm = $("taskForm");
let task = null;
function startTask({ act, batch }) {
  const b = visible().find((x) => x.id === batch);
  if (act === "ack") {
    b.ack = { level: condition(b).level, by: user.name };
    openAlerts(b).forEach((a) => { a.ack ??= user.name; });
    return update();
  }
  const subject = b.product;
  task = { act, subject, batch };
  const [title, field, button] = TASKS[act];
  taskForm.reset();
  $("taskTitle").textContent = `${title}: ${subject}`;
  $("taskLabel").textContent = field;
  $("taskSave").textContent = button;
  $("taskType").hidden = $("taskPriority").hidden = act !== "ticket";
  $("taskHint").textContent = act !== "action" ? "" : `${condition(b).text} This is added to the blockchain records.${usesEsp(b) ? "" : " The simulated unit then returns to a safe state."}`;
  showError(taskForm, "");
  $("taskDialog").showModal();
  taskForm.elements.text.focus();
}
taskForm.onsubmit = (e) => {
  e.preventDefault();
  const { text, priority, type } = formData(taskForm), { act, subject, batch } = task;
  const b = visible().find((x) => x.id === batch);
  if (!text) return showError(taskForm, "Write a few words first.");
  const entry = { subject, text, by: user.name, uid: user.id, t: Date.now() };
  if (act === "ticket") state.tickets.push({ ...entry, id: newId(), no: state.tickets.length + 1, priority, type, done: false, unsent: true });
  if (act === "note") state.notes.push(entry);
  if (act === "action") {
    record(b, "Corrective action", `${subject}: ${text}`);
    checked = null;
    if (!usesEsp(b)) {
      Object.assign(b, { set: { temp: (b.tMin + b.tMax) / 2, hum: (b.hMin + b.hMax) / 2 }, drift: 0, trendFrom: Date.now() });
      if (state.sim[b.id]) state.sim[b.id].fault = null;
    }
  }
  $("taskDialog").close();
  toast({ ticket: `${type} sent to the admin.`, note: "Note saved. See Tickets.", action: "Action saved to the blockchain records." }[act], true);
  update();
  if (act === "ticket") sync();
};

$("callSupport").onclick = () => {
  if (state.support) location.href = `tel:${state.support}`;
  else if (user.admin) { location.hash = "settings"; toast("Add the support phone number in Settings first."); }
  else toast("The admin has not added a support phone number yet.");
};
$("supportForm").onsubmit = (e) => {
  e.preventDefault();
  state.support = formData(e.target).phone.replace(/[^+\d]/g, "");
  e.target.elements.phone.value = state.support;
  toast(state.support ? "Support number saved." : "Support number removed.", true);
  save();
};

// Help panel: ready-made questions answered from the current data
const QUESTIONS = {
  "Which products need attention?": () => notices().map((n) => n.text).join("\n") || "None. Everything is within limits.",
  "Which tickets are open?": () => ownPosts(state.tickets).filter((t) => !t.done).map((t) => `#${t.no} ${t.subject}: ${t.text}`).join("\n") || "No open tickets.",
  "Are the blockchain records safe?": () => {
    const bad = brokenRecords();
    return bad.length ? `No. Block #${bad.join(", #")} was changed.` : `Yes. All ${state.chain.length} records are unchanged.`;
  },
  "How do I connect the ESP32?": () => "Open Settings, enter the ESP32 address and choose a batch. Both must be on the same Wi-Fi.",
};
$("questions").innerHTML = Object.keys(QUESTIONS).map((q) => `<button class="outline">${q}</button>`).join("");
$("questions").onclick = (e) => {
  const answer = QUESTIONS[e.target.textContent];
  if (!answer) return;
  $("answer").textContent = answer();
  animate($("answer"), [{ opacity: 0, transform: "translateY(6px)" }, {}], 300);
};
$("help").onclick = () => {
  const open = $("helpPanel").hidden;
  $("helpPanel").hidden = !open;
  $("help").setAttribute("aria-expanded", open);
  $("answer").textContent = "";
  if (open) animate($("helpPanel"), [{ opacity: 0, transform: "translateY(16px)" }, {}], 300);
};

$("liveBatch").onchange = (e) => { selected = e.target.value; hover = {}; update(); };
$("search").oninput = $("stageFilter").onchange = $("alertFilter").onchange = $("chainBatch").onchange = $("chainEvent").onchange = render;

$("verify").onclick = () => {
  checked = brokenRecords();
  render();
  $("chain").querySelectorAll("tr").forEach((el, i) => { if (i < 20) animate(el, [{ opacity: 0.2 }, {}], 250, i * 20); });
};
$("tamper").onclick = () => {
  const r = state.tampered ? state.chain[state.tampered.no - 1] : ownRecords()[0];
  if (!r) return;
  if (state.tampered) {
    r.detail = state.tampered.detail;
    state.tampered = null;
  } else {
    state.tampered = { no: r.no, detail: r.detail };
    r.detail = r.detail.replace(/\d+ kg/, "9999 kg");
  }
  checked = null;
  update();
};

document.querySelectorAll("[data-close]").forEach((x) => { x.onclick = () => x.closest("dialog").close(); });
const names = (o) => Object.keys(o).map((x) => `<option value="${x}">`).join("");
$("products").innerHTML = names(PRODUCTS);
$("cities").innerHTML = CITIES.map((x) => `<option value="${x}">`).join("");
$("stageFilter").innerHTML = `<option value="">All stages</option>${STAGES.map((s, i) => `<option value="${i}">${s}</option>`).join("")}`;

const batchForm = $("batchForm"), sensorForm = $("sensorForm"), limitsForm = $("limitsForm");
$("openBatch").onclick = () => {
  batchForm.reset();
  batchForm.elements.id.value = nextId();
  showError(batchForm, "");
  $("batchDialog").showModal();
  batchForm.elements.product.focus();
};
batchForm.elements.product.oninput = (e) => {
  PRODUCTS[e.target.value]?.forEach((v, i) => { batchForm.elements[["tMin", "tMax", "hMin", "hMax"][i]].value = v; });
};
batchForm.onsubmit = (e) => {
  e.preventDefault();
  const info = formData(batchForm);
  info.id = info.id.toUpperCase();
  info.qty = +info.qty;
  if (!info.product || !info.from || !info.to || !info.storage) return showError(batchForm, "Fill in every field.");
  if (state.batches.some((b) => b.id === info.id)) return showError(batchForm, "This batch ID is already used.");
  if (!readLimits(info)) return showError(batchForm, "Each minimum must be lower than its maximum.");
  selected = addBatch(info).id;
  checked = null;
  $("batchDialog").close();
  update();
};

function fillSettings() {
  const list = visible().filter((b) => b.stage < 3);
  const options = list.map((b) => `<option value="${b.id}">${b.id} ${esc(b.product)}</option>`).join("");
  for (const [form, pick] of [[limitsForm, selected], [sensorForm, state.esp?.batch ?? selected]]) {
    form.elements.batch.innerHTML = options;
    if (list.some((b) => b.id === pick)) form.elements.batch.value = pick;
    form.querySelector(".primary").disabled = !list.length;
    showError(form, list.length ? "" : "Register a batch first.");
  }
  sensorForm.elements.url.value = state.esp?.url ?? "";
  $("limitsSaved").textContent = "";
  $("supportForm").elements.phone.value = state.support;
  fillLimits();
}
function fillLimits() {
  const b = visible().find((x) => x.id === limitsForm.elements.batch.value);
  for (const k of ["tMin", "tMax", "hMin", "hMax"]) limitsForm.elements[k].value = b?.[k] ?? "";
}
limitsForm.elements.batch.onchange = () => { $("limitsSaved").textContent = ""; showError(limitsForm, ""); fillLimits(); };
limitsForm.onsubmit = (e) => {
  e.preventDefault();
  $("limitsSaved").textContent = "";
  const info = formData(limitsForm), b = visible().find((x) => x.id === info.batch);
  if (!readLimits(info)) return showError(limitsForm, "Each minimum must be lower than its maximum.");
  showError(limitsForm, "");
  const { tMin, tMax, hMin, hMax } = info;
  Object.assign(b, { tMin, tMax, hMin, hMax, trendFrom: 0 });
  record(b, "Limits changed", `Limits ${tMin} to ${tMax} °C, ${hMin} to ${hMax} %`);
  checked = null;
  $("limitsSaved").textContent = "✓ Saved and added to the blockchain records";
  update();
};
sensorForm.onsubmit = (e) => {
  e.preventDefault();
  const { url: typed, batch } = formData(sensorForm);
  if (location.protocol === "https:") return showError(sensorForm, "Browsers block a Wi-Fi sensor on an online page. Use the Wi-Fi version for the real ESP32.");
  let url;
  try { url = new URL(/^https?:\/\//i.test(typed) ? typed : `http://${typed}`); } catch { return showError(sensorForm, "Enter an address such as 192.168.1.50"); }
  if (url.pathname === "/") url.pathname = "/data";
  if (state.esp && state.esp.batch !== batch) clearReadings(state.esp.batch);
  if (state.esp?.batch !== batch) clearReadings(batch);
  state.esp = { url: url.href, batch };
  selected = batch;
  showError(sensorForm, "");
  tick();
};
$("disconnect").onclick = () => {
  clearReadings(state.esp.batch);
  state.esp = null;
  sensorForm.elements.url.value = "";
  tick();
};
$("reset").onclick = () => {
  if (confirm("Delete all batches and records, and load the demo data again?")) { demoData(); fillSettings(); update(); sync(); }
};

$("menu").onclick = () => document.body.classList.toggle("menu-open");
$("shade").onclick = () => document.body.classList.remove("menu-open");
addEventListener("keydown", (e) => { if (e.key === "Escape") document.body.classList.remove("menu-open"); });

// Hover, touch or arrow keys show the exact value on a chart.
for (const key in METRICS) {
  const box = $(key + "Chart");
  const show = (t) => { hover[key] = t; drawMetric(shown, key); };
  box.onpointermove = (e) => {
    const data = chartData(shown);
    if (data.length < 2) return;
    const r = box.getBoundingClientRect(), t0 = data[0].t, t1 = data.at(-1).t;
    const t = t0 + ((e.clientX - r.left - 34) / (r.width - 44)) * (t1 - t0);
    show(data.reduce((a, d) => (Math.abs(d.t - t) < Math.abs(a.t - t) ? d : a)).t);
  };
  box.onpointerleave = box.onblur = () => show(null);
  box.onkeydown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key], data = chartData(shown);
    if (!step || data.length < 2) return;
    e.preventDefault();
    const i = data.findIndex((d) => d.t === hover[key]);
    show(data[i < 0 ? data.length - 1 : Math.min(data.length - 1, Math.max(0, i + step))].t);
  };
}
addEventListener("resize", render);
addEventListener("hashchange", openPage);
for (const type of ["click", "submit", "change"]) document.addEventListener(type, pull, true);
// Keeps an admin tab and an employee tab of this browser in step.
addEventListener("storage", (e) => {
  if (e.key !== STORE) return;
  pull();
  render();
});

signIn(USERS.find((u) => u.id === sessionStorage.getItem("user")) ?? null);
tick();
setInterval(tick, EVERY);
sync();
setInterval(() => { if (!document.hidden) sync(); }, 5000);
