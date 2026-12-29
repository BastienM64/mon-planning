/* Mes heures : gardes, pauses et historique. Tout est enregistré sur l'appareil. */
{
const KEY = "heures:v1";
const DEMO = !!window.HEURES_DEMO;
const MIN = 60e3, HOUR = 3600e3, DAY = 24 * HOUR;
const AVANCE = HOUR; // une pause ou une reprise peut être validée jusqu'à 1 h à l'avance
const SEUIL = 35 * HOUR; // au-delà, la semaine affiche le dépassement

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`;
const nowMin = () => Math.floor(Date.now() / MIN) * MIN;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- Dates et durées ---------- */
const hm = (t) => { const d = new Date(t); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
const ymd = (t) => { const d = new Date(t); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
const dur = (ms) => { const m = Math.max(0, Math.round(ms / MIN)); return Math.floor(m / 60) + "h" + pad(m % 60); };
const durShort = (ms) => { const m = Math.max(0, Math.round(ms / MIN)); return m < 60 ? m + " min" : dur(ms); };
const fdate = (t, o) => new Intl.DateTimeFormat("fr-FR", o).format(t);
const monday = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime(); };
const monthStart = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };
const addMonths = (t, n) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime(); };
/* "HH:MM" posée à partir d'un instant : si l'heure est déjà passée, c'est le lendemain */
function timeAfter(base, str, strict) {
  const [h, m] = str.split(":").map(Number), d = new Date(base);
  let t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
  if (strict ? t <= base : t < base) t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, h, m).getTime();
  return t;
}

/* "HH:MM" la plus proche de maintenant : à 00h05, 23:58 veut dire hier soir */
function nearest(str) {
  const [h, m] = str.split(":").map(Number), d = new Date();
  return [-1, 0, 1].map((n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).getTime()).sort((a, b) => Math.abs(a - d) - Math.abs(b - d))[0];
}

/* ---------- Données ---------- */
const blank = () => ({ shifts: [], presets: { nuit: ["20:00", "08:00"], pnuit: ["00:00", "01:00"], jour: ["08:00", "20:00"], pjour: ["12:00", "12:30"] }, lastBackup: null });
const okTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
function clean(raw) {
  const out = blank();
  if (!raw || typeof raw !== "object") return out;
  const num = (v) => typeof v === "number" && isFinite(v);
  for (const s of Array.isArray(raw.shifts) ? raw.shifts : []) {
    if (!s || !num(s.start) || !(s.end === null || (num(s.end) && s.end > s.start))) continue;
    out.shifts.push({
      id: String(s.id || uid()), start: s.start, end: s.end,
      breaks: (Array.isArray(s.breaks) ? s.breaks : []).filter((b) => b && num(b.start) && (num(b.end) || (b.end === null && s.end === null))).map((b) => ({ start: b.start, end: b.end })),
      note: typeof s.note === "string" ? s.note : ""
    });
  }
  for (const k of Object.keys(out.presets)) { const p = raw.presets?.[k]; if (Array.isArray(p) && okTime(p[0]) && okTime(p[1])) out.presets[k] = [p[0], p[1]]; }
  if (num(raw.lastBackup)) out.lastBackup = raw.lastBackup;
  return out;
}
let loadProblem = false;
function load() {
  if (DEMO) return demoData();
  let raw = null;
  try { raw = localStorage.getItem(KEY); return clean(raw ? JSON.parse(raw) : null); }
  catch (e) { // données illisibles : on les garde de côté au lieu de les écraser
    loadProblem = true;
    try { if (raw) localStorage.setItem(KEY + ":illisible", raw); } catch (_) {}
    return blank();
  }
}
function save() {
  db.shifts.sort((a, b) => a.start - b.start);
  if (DEMO) return true;
  try { localStorage.setItem(KEY, JSON.stringify(db)); return true; }
  catch (e) { toast("Enregistrement impossible sur cet appareil. Fais une sauvegarde."); return false; }
}
/* Applique un changement, l'enregistre et propose de l'annuler */
function change(msg, fn) {
  const before = JSON.stringify(db);
  fn();
  const ok = save();
  render();
  if (ok && msg) toast(msg, "Annuler", () => { db = clean(JSON.parse(before)); save(); render(); });
}

const live = () => db.shifts.find((s) => s.end === null);
const openBreak = (s) => s.breaks.find((b) => b.end === null);
function calc(s) {
  const end = s.end ?? Math.max(s.start, nowMin());
  const amp = end - s.start;
  const pause = s.breaks.reduce((n, b) => n + Math.max(0, Math.min(b.end ?? end, end) - b.start), 0);
  return { end, amp, pause, work: Math.max(0, amp - pause) };
}
const total = (list) => list.reduce((t, s) => { const c = calc(s); t.amp += c.amp; t.pause += c.pause; t.work += c.work; return t; }, { amp: 0, pause: 0, work: 0, n: list.length });
/* Une garde compte entièrement dans la semaine et le mois où elle commence */
const inWeek = (t) => { const w = monday(t); return db.shifts.filter((s) => monday(s.start) === w); };
const inMonth = (t) => { const m = monthStart(t); return db.shifts.filter((s) => monthStart(s.start) === m); };
const nightSpan = (start, end) => { const h = new Date(start).getHours(); return h >= 18 || h < 5 || ymd(start) !== ymd(end - 1); };
const isNight = (s) => nightSpan(s.start, calc(s).end);

function demoData() {
  const d = blank(), t0 = new Date(), at = (days, h, m = 0) => new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() - days, h, m).getTime();
  const dow = (days) => new Date(at(days, 12)).getDay();
  for (let i = 1; i < 75; i++) {
    const wk = Math.floor((at(i, 12) - monday(0)) / (7 * DAY)) % 4, wd = dow(i);
    const night = [[1, 2, 6, 0], [2, 3, 4], [1, 2], [1, 2, 3, 4]][wk].includes(wd), day = wk === 2 && (wd === 6 || wd === 0);
    if (!night && !day) continue;
    const j = (i * 7) % 5, s = { id: "d" + i, start: at(i, day ? 8 : 20), end: day ? at(i, 20, j * 5) : at(i - 1, 8, j * 6), breaks: [], note: "" };
    if (s.end > Date.now() - 6 * HOUR) continue;
    const p = s.start + (4 + j / 4) * HOUR;
    s.breaks.push({ start: p, end: p + (30 + j * 5) * MIN });
    if (j % 2) s.breaks.push({ start: p + 4 * HOUR, end: p + 4 * HOUR + 25 * MIN });
    if (j === 3) s.note = "Pause décalée, départ à 2h";
    d.shifts.push(s);
  }
  const n = nowMin();
  d.shifts.push({ id: "live", start: n - 6 * HOUR - 12 * MIN, end: null, breaks: [{ start: n - 2 * HOUR - 40 * MIN, end: n - 2 * HOUR - 5 * MIN }], note: "" });
  d.shifts.sort((a, b) => a.start - b.start);
  d.lastBackup = Date.now();
  return d;
}

/* ---------- Icônes ---------- */
const I = {
  gear: '<svg viewBox="0 0 24 24"><path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M9 6v12M15 6v12" stroke-width="3.4"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor"/></svg>',
  moon: '<svg viewBox="0 0 24 24" role="img" aria-label="Nuit"><path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7z" fill="currentColor"/></svg>',
  sun: '<svg class="sun" viewBox="0 0 24 24" role="img" aria-label="Jour"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M14.5 6 8.5 12l6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="m9.5 6 6 6-6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="m6 9.5 6 6 6-6"/></svg>',
  bin: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4.8h4V7M7 7l.8 12.2h8.4L17 7"/></svg>'
};

/* ---------- Cadran 24 h : minuit en haut, midi en bas ---------- */
const angle = (t) => { const d = new Date(t); return (d.getHours() + d.getMinutes() / 60) * 15; };
const polar = (a, r) => { const x = (a - 90) * Math.PI / 180; return [(150 + r * Math.cos(x)).toFixed(2), (150 + r * Math.sin(x)).toFixed(2)]; };
function arc(from, ms, r) {
  const a = angle(from), sweep = Math.min(359.9, Math.max(.01, ms / DAY * 360));
  return `M${polar(a, r)}A${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${polar(a + sweep, r)}`;
}
function dial(s) {
  const R = 130;
  let ticks = "";
  for (let h = 0; h < 24; h++) if (h % 6) { const a = h * 15; ticks += `<path d="M${polar(a, 108)}L${polar(a, h % 3 ? 105 : 102)}"/>`; }
  const labels = [0, 6, 12, 18].map((h) => { const [x, y] = polar(h * 15, 100); return `<text x="${x}" y="${+y + 4.5}">${h}h</text>`; }).join("");
  let g = "";
  if (s) {
    const c = calc(s);
    g += `<path d="${arc(s.start, c.amp, R)}" stroke="url(#g)" stroke-width="24"/>`;
    for (const b of s.breaks) {
      const ms = Math.min(b.end ?? c.end, c.end) - b.start;
      if (ms > 0) g += `<path d="${arc(b.start, ms, R)}" style="stroke:var(--cut)" stroke-width="24" stroke-linecap="butt"/><path d="${arc(b.start, ms, R)}" style="stroke:var(--brk)" stroke-width="7" stroke-linecap="butt"/>`;
    }
    const [x, y] = polar(angle(c.end), R);
    g += `<circle cx="${x}" cy="${y}" r="8" fill="#fff" stroke="none"/>`;
  }
  return `<svg viewBox="0 0 300 300" aria-hidden="true"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--acc2)"/><stop offset="1" style="stop-color:var(--acc)"/></linearGradient></defs>
    <circle cx="150" cy="150" r="${R}" style="stroke:var(--ring)" stroke-width="28"/><circle cx="150" cy="150" r="${R}" style="stroke:var(--field)" stroke-width="24"/>
    <g style="stroke:var(--tick)" stroke-width="1.6">${ticks}</g><g style="fill:var(--muted)" stroke="none" font-size="13" font-weight="600" text-anchor="middle">${labels}</g>${g}</svg>`;
}

/* ---------- Écran Garde ---------- */
function renderHome() {
  const cur = live(), last = cur || db.shifts.filter((s) => s.end <= Date.now()).at(-1), br = cur && openBreak(cur), c = last && calc(last);
  let mid, acts;
  const ahead = cur && !br && cur.breaks.find((b) => b.end > nowMin());
  if (cur && br && br.start > nowMin()) {
    mid = `<div class="state pause">Pause à ${hm(br.start)}</div><div class="big num">${dur(c.work)}</div><div class="sub">commence dans ${durShort(br.start - nowMin())}</div>`;
    acts = `<button class="btn main" data-act="resume">${I.play}Reprendre</button><button class="btn soft" data-act="stop">${I.stop}Terminer</button>`;
  } else if (ahead) {
    mid = `<div class="state pause on">En pause</div><div class="big num">${durShort(c.end - ahead.start)}</div><div class="sub">reprise à ${hm(ahead.end)}<br>${dur(c.work)} de travail</div>`;
    acts = `<button class="btn main" data-act="pause">${I.pause}Pause</button><button class="btn soft" data-act="stop">${I.stop}Terminer</button>`;
  } else if (cur && br) {
    mid = `<div class="state pause on">En pause</div><div class="big num">${durShort(c.end - br.start)}</div><div class="sub">depuis ${hm(br.start)}<br>${dur(c.work)} de travail</div>`;
    acts = `<button class="btn main" data-act="resume">${I.play}Reprendre</button><button class="btn soft" data-act="stop">${I.stop}Terminer</button>`;
  } else if (cur) {
    mid = `<div class="state on">En garde</div><div class="big num">${dur(c.work)}</div><div class="sub">depuis ${hm(cur.start)}${c.pause ? `<br>${durShort(c.pause)} de pause` : ""}</div>`;
    acts = `<button class="btn main" data-act="pause">${I.pause}Pause</button><button class="btn soft" data-act="stop">${I.stop}Terminer</button>`;
  } else {
    mid = last ? `<div class="state off">Dernière garde</div><div class="big num">${dur(c.work)}</div><div class="sub">${fdate(last.start, { weekday: "short", day: "numeric", month: "short" })}<br>${hm(last.start)} à ${hm(last.end)}</div>`
      : `<div class="state off">Aucune garde</div><div class="big num">0h00</div><div class="sub">Lance ta première garde</div>`;
    acts = `<button class="btn main" data-act="start">${I.play}Commencer la garde</button>`;
  }
  const now = Date.now(), w = total(inWeek(now)), m = total(inMonth(now));
  let html = `<div class="head"><h1>Mes heures</h1><button class="round glass" data-act="settings" aria-label="Réglages">${I.gear}</button></div>`;
  if (DEMO) html += `<p class="demo">Aperçu avec des gardes d'exemple. Rien n'est enregistré ici.</p>`;
  if (loadProblem) html += `<div class="alert glass">Les données de cet appareil étaient illisibles. Restaure ta dernière sauvegarde.<button class="link" data-act="settings">Ouvrir</button></div>`;
  html += `<section class="dialcard glass"><div class="dial">${dial(last)}<div class="mid">${mid}</div></div><div class="acts${cur ? "" : " one"}">${acts}</div></section>`;
  if (cur && c.amp > 14 * HOUR) html += `<div class="alert glass">Garde ouverte depuis ${dur(c.amp)}. Oublié de la terminer ?<button class="link" data-act="edit" data-id="${esc(cur.id)}">Corriger</button></div>`;
  html += `<section class="tiles">
    <button class="tile glass" data-act="gomonth"><span>Cette semaine</span><b class="num">${dur(w.work)}</b><span class="${w.work > SEUIL ? "over" : ""}">${w.work > SEUIL ? `+${dur(w.work - SEUIL)} après 35 h` : plural(w.n, "garde")}</span></button>
    <button class="tile glass" data-act="gomonth"><span>${cap(fdate(now, { month: "long" }))}</span><b class="num">${dur(m.work)}</b><span>${plural(m.n, "garde")}</span></button></section>`;
  if (last) {
    html += `<section class="list glass"><div><span class="k">${cur ? "Début" : "Horaires"}</span><span class="v num">${hm(last.start)}${cur ? "" : ` à ${hm(last.end)}`}</span></div>`;
    if (last.breaks.length) html += `<div><span class="k">Pause${last.breaks.length > 1 ? "s" : ""}</span><span class="v num">${last.breaks.map((b) => `<span>${hm(b.start)} à ${b.end === null ? "…" : hm(b.end)}</span>`).join(", ")}</span></div>`;
    html += `<button class="link" data-act="edit" data-id="${esc(last.id)}">Modifier les horaires</button></section>`;
  }
  const since = db.lastBackup ?? db.shifts[0]?.start;
  if (!DEMO && since && now - since > 30 * DAY) html += `<div class="alert glass"><span>${db.lastBackup ? `Dernière sauvegarde le ${fdate(db.lastBackup, { day: "numeric", month: "long" })}.` : "Tes heures n'ont encore jamais été sauvegardées."}</span><button class="link" data-act="backup">Sauvegarder</button></div>`;
  $("home").innerHTML = html;
  fitHome();
}
/* Fait tenir l'écran Garde sans défilement : le cadran rétrécit si une ligne s'ajoute */
function fitHome() {
  const h = $("home"), d = h.querySelector(".dial");
  if (h.hidden || !d) return;
  h.classList.remove("scroll"); d.style.width = ""; d.style.removeProperty("--k");
  const over = h.scrollHeight - h.clientHeight;
  if (over > 0) {
    const w = Math.max(230, d.offsetWidth - over);
    d.style.width = w + "px"; d.style.setProperty("--k", Math.min(1, w / 300));
  }
  h.classList.toggle("scroll", h.scrollHeight > h.clientHeight + 1);
}
addEventListener("resize", () => fitHome());

/* ---------- Écran Historique ---------- */
function shiftRow(s, max) {
  const c = calc(s), pct = (n) => (n * 100).toFixed(2) + "%";
  const gaps = s.breaks.filter((b) => b.start < c.end).map((b) => `<i style="left:${pct((b.start - s.start) / c.amp)};width:${pct(((b.end ?? c.end) - b.start) / c.amp)}"></i>`).join("");
  return `<button class="shift" data-act="edit" data-id="${esc(s.id)}">
    <span class="d">${fdate(s.start, { weekday: "short" })}<b class="num">${new Date(s.start).getDate()}</b></span>
    <span class="h num">${isNight(s) ? I.moon : I.sun}${hm(s.start)} à ${s.end === null ? "…" : hm(s.end)}</span><span class="w num">${dur(c.work)}</span>
    <span><span class="bar" style="display:block;width:${pct(c.amp / max)}">${c.amp ? gaps : ""}</span></span><span class="p">${s.end === null ? "en cours" : c.pause ? durShort(c.pause) + " de pause" : "sans pause"}</span>
    ${s.note ? `<span class="n">${esc(s.note)}</span>` : ""}</button>`;
}
function renderHistory() {
  const list = inMonth(month), t = total(list), nowM = monthStart(Date.now());
  const lastM = Math.max(nowM, ...db.shifts.slice(-1).map((s) => monthStart(s.start)));
  let html = `<div class="head"><h1>Historique</h1><button class="round glass" data-act="settings" aria-label="Réglages">${I.gear}</button></div>
    <div class="monthnav"><button class="round glass" data-act="month" data-n="-1" aria-label="Mois précédent">${I.left}</button>
    <button class="name" data-act="months">${cap(fdate(month, { month: "long", year: "numeric" }))}${I.down}</button>
    <button class="round glass" data-act="month" data-n="1" aria-label="Mois suivant" ${month >= lastM ? "disabled" : ""}>${I.right}</button></div>`;
  if (!list.length) {
    html += `<div class="empty glass"><b>Aucune garde ce mois-ci</b>Ajoute une garde passée avec le bouton +.</div>`;
  } else {
    html += `<section class="sum glass"><div class="lead"><b class="num">${dur(t.work)}</b><span>de travail</span></div>
      <div><span>Amplitude</span><b class="num">${dur(t.amp)}</b></div><div><span>Pauses</span><b class="num">${dur(t.pause)}</b></div><div><span>Gardes</span><b class="num">${t.n}</b></div></section>`;
    const max = Math.max(...list.map((s) => calc(s).amp), HOUR), weeks = new Map();
    for (const s of [...list].reverse()) { const w = monday(s.start); weeks.set(w, [...(weeks.get(w) || []), s]); }
    for (const [w, rows] of weeks) {
      const full = inWeek(w), tw = total(full), other = full.filter((s) => monthStart(s.start) !== month);
      const extra = other.length ? `<small>avec ${plural(other.length, "garde")} ${other[0].start < month ? "de " : "en "}${fdate(other[0].start, { month: "long" })}</small>` : "";
      html += `<section class="week"><header><h3>Semaine du ${fdate(w, { day: "numeric", month: "short" })}</h3><p class="num">${dur(tw.work)}${tw.work > SEUIL ? `<small class="over">+${dur(tw.work - SEUIL)} après 35 h</small>` : ""}${extra}</p></header>
        <div class="shifts glass">${rows.map((s) => shiftRow(s, max)).join("")}</div></section>`;
    }
  }
  $("history").innerHTML = html;
}

function render() { if (tab === "home") renderHome(); else renderHistory(); }
function setTab(t) {
  tab = t;
  document.documentElement.classList.toggle("fixed", t === "home");
  $("home").hidden = t !== "home"; $("history").hidden = t !== "history";
  document.querySelectorAll(".tabs button").forEach((b) => b.dataset.tab === t ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  render(); scrollTo(0, 0);
}

/* ---------- Message en bas d'écran ---------- */
let toastTimer, toastFn;
function toast(msg, action, fn) {
  clearTimeout(toastTimer); toastFn = fn;
  $("toast").className = "toast glass" + (action ? "" : " plain");
  $("toast").innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="link" data-act="toast">${esc(action)}</button>` : ""}`;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, action ? 7000 : 4500);
}

/* ---------- Feuilles ---------- */
const sheet = $("sheet");
function openSheet(html) { sheet.innerHTML = html; if (!sheet.open) sheet.showModal(); $("sheetTitle").focus({ preventScroll: true }); sheet.scrollTop = 0; document.documentElement.classList.add("locked"); }
function closeSheet() { if (sheet.open) sheet.close(); draft = ask = null; }
sheet.addEventListener("close", () => { document.documentElement.classList.remove("locked"); draft = ask = null; render(); });
const topBar = (title, right) => `<div class="bar-top">${right ? `<button class="link" data-act="close">Annuler</button>` : "<span></span>"}<h2 id="sheetTitle" tabindex="-1" autofocus>${title}</h2>${right || `<button class="link" data-act="close">Fermer</button>`}</div>`;

/* Valider l'heure d'une pause ou d'une reprise */
let ask = null;
function openAsk(kind) {
  const s = live(), b = s && openBreak(s);
  if (!s || (kind === "resume") !== !!b) return;
  ask = { kind, t: nowMin(), touched: false };
  const step = (n) => `<button data-act="step" data-n="${n}" aria-label="${n > 0 ? "Ajouter" : "Retirer"} ${Math.abs(n)} min">${n > 0 ? "+" : "−"}${Math.abs(n)}</button>`;
  openSheet(topBar(kind === "pause" ? "Début de la pause" : "Reprise", "<span></span>") +
    `<div class="askbox"><input type="time" id="askTime" aria-label="Heure">
      <p id="askHint"></p><div class="steps">${[-5, -1, 1, 5].map(step).join("")}</div></div>
    <p class="err" id="askErr" role="alert"></p><button class="btn main" id="askOk" data-act="askok"></button>` +
    (kind === "resume" ? `<button class="btn warn" data-act="dropbreak">Annuler cette pause</button>` : ""));
  drawAsk();
}
function drawAsk(typing) {
  const s = live(), b = openBreak(s), now = nowMin();
  if (!ask.touched) ask.t = now; // tant qu'on n'a rien changé, l'heure suit l'horloge
  const { t, kind } = ask, others = s.breaks.filter((x) => x !== b), prev = Math.max(s.start, ...others.map((x) => x.end));
  let err = "";
  if (t === null) err = "Indique l'heure.";
  else if (t > now + AVANCE) err = "Une heure à l'avance au maximum.";
  else if (kind === "resume" && t <= b.start) err = `La pause a commencé à ${hm(b.start)}.`;
  else if (kind === "pause" && t < prev) err = prev === s.start ? `La garde a commencé à ${hm(prev)}.` : `La pause précédente finit à ${hm(prev)}.`;
  ask.err = err;
  if (!typing) $("askTime").value = hm(t ?? now);
  $("askErr").textContent = err;
  $("askHint").textContent = err ? "" : kind === "resume" ? `Pause de ${durShort(t - b.start)}` : t === now ? "maintenant" : t < now ? `il y a ${durShort(now - t)}` : `dans ${durShort(t - now)}`;
  $("askOk").disabled = !!err;
  $("askOk").textContent = err ? "Valider" : `Valider ${hm(t)}`;
}

/* Ajouter ou modifier une garde */
let draft = null;
function openEdit(s) {
  if (s) draft = { id: s.id, live: s.end === null, date: ymd(s.start), start: hm(s.start), end: s.end === null ? "" : hm(s.end), note: s.note, breaks: s.breaks.map((b) => ({ a: hm(b.start), b: b.end === null ? "" : hm(b.end) })) };
  else {
    const [a, b] = db.presets.nuit, d = new Date();
    draft = { id: null, live: false, date: ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)), start: a, end: b, note: "", breaks: [] };
  }
  const chip = (k, name) => `<button type="button" data-act="preset" data-k="${k}">${name}<small class="num">${db.presets[k].join(" à ")}</small></button>`;
  openSheet(topBar(s ? (draft.live ? "Garde en cours" : "Modifier la garde") : "Ajouter une garde", `<button class="link" data-act="saveshift">Enregistrer</button>`) +
    (s ? "" : `<div class="chips">${chip("nuit", "Nuit")}${chip("jour", "Jour")}</div>`) +
    `<div class="box"><div class="row"><label for="fDate">Date de début</label><input type="date" id="fDate" value="${draft.date}"></div>
      <div class="row"><label for="fStart">Début</label><input type="time" id="fStart" value="${draft.start}"></div>
      <div class="row"><label for="fEnd">Fin<small id="endHint"></small></label><input type="time" id="fEnd" value="${draft.end}"></div></div>
    <h3>Pauses</h3><div class="box" id="breaks"></div>
    <div class="box recap" id="recap"></div><p class="err" id="err" role="alert"></p>
    <div class="box"><textarea id="fNote" aria-label="Note" placeholder="Note (facultatif)">${esc(draft.note)}</textarea></div>` +
    (s ? `<button class="btn warn" data-act="delete">${I.bin}Supprimer la garde</button>` : ""));
  drawBreaks(); updateDraft();
}
function drawBreaks() {
  $("breaks").innerHTML = draft.breaks.map((b, i) => `<div class="row"><span class="pair"><input type="time" id="ba${i}" data-i="${i}" data-f="a" value="${b.a}" aria-label="Début de la pause ${i + 1}">à<input type="time" id="bb${i}" data-i="${i}" data-f="b" value="${b.b}" aria-label="Fin de la pause ${i + 1}"></span><button class="x" data-act="delbreak" data-i="${i}" aria-label="Retirer la pause ${i + 1}">${I.bin}</button></div>`).join("") +
    `<div class="row"><button class="link" data-act="addbreak">Ajouter une pause</button></div>`;
}
/* Première pause : celle des réglages si elle tient dans la garde. Sinon une demi-heure. */
function nextBreak() {
  const d = draft, half = 30 * MIN;
  if (!d.date || !d.start) return { a: db.presets.pnuit[0], b: db.presets.pnuit[1] };
  const start = timeAfter(new Date(d.date + "T00:00").getTime(), d.start), going = d.live && !d.end;
  const end = d.end ? timeAfter(start, d.end, true) : going ? Math.max(start, nowMin()) : start + 12 * HOUR;
  if (!d.breaks.length) {
    const [a, b] = db.presets[nightSpan(start, d.end ? end : start + 12 * HOUR) ? "pnuit" : "pjour"];
    if (timeAfter(timeAfter(start, a), b, true) <= end) return { a, b };
  }
  if (going) return { a: hm(Math.max(start, end - half)), b: hm(end) };
  const p = d.breaks.at(-1), from = Math.min(p?.a && p.b ? timeAfter(timeAfter(start, p.a), p.b, true) + 2 * HOUR : start + 4 * HOUR, end - half);
  return { a: hm(from), b: hm(from + half) };
}
/* Transforme la saisie en horaires réels et vérifie leur cohérence */
function readDraft() {
  const d = draft, fail = (error) => ({ error });
  if (!d.date) return fail("Indique la date de début.");
  if (!d.start) return fail("Indique l'heure de début.");
  const [y, mo, da] = d.date.split("-").map(Number), [h, mi] = d.start.split(":").map(Number);
  const start = new Date(y, mo - 1, da, h, mi).getTime(), now = nowMin();
  let end = null;
  if (d.end) { if (d.end === d.start) return fail("Le début et la fin sont identiques."); end = timeAfter(start, d.end, true); }
  else if (!d.live) return fail("Indique l'heure de fin.");
  else if (start > now) return fail("Une garde en cours ne peut pas commencer dans le futur.");
  const limit = end ?? now + AVANCE, breaks = [];
  for (const b of d.breaks) {
    if (!b.a) return fail("Indique le début de la pause.");
    const a = timeAfter(start, b.a), z = b.b ? timeAfter(a, b.b, true) : null;
    if (z === null && end !== null) return fail(`Indique la fin de la pause de ${b.a}.`);
    if (a > limit || (z !== null && z > limit)) return fail(`La pause de ${b.a} sort des horaires de la garde.`);
    breaks.push({ start: a, end: z });
  }
  breaks.sort((p, q) => p.start - q.start);
  for (let i = 1; i < breaks.length; i++) if (breaks[i - 1].end === null || breaks[i].start < breaks[i - 1].end) return fail("Deux pauses se chevauchent.");
  const clash = db.shifts.find((s) => s.id !== d.id && start < calc(s).end && s.start < (end ?? Math.max(now, start + 1)));
  if (clash) return fail(`Ces horaires chevauchent la garde du ${fdate(clash.start, { day: "numeric", month: "long" })}.`);
  return { shift: { id: d.id || uid(), start, end, breaks, note: d.note.trim() } };
}
function updateDraft(show) {
  const r = readDraft();
  $("endHint").textContent = !draft.end ? "en cours" : draft.start && draft.end <= draft.start ? "le lendemain" : "le même jour";
  if (r.shift) {
    const c = calc(r.shift);
    $("recap").innerHTML = [["Amplitude", c.amp], ["Pauses", c.pause], ["Travail", c.work]].map(([k, v]) => `<div><span>${k}</span><b class="num">${dur(v)}</b></div>`).join("");
    $("err").textContent = "";
  } else if (show || draft.touched) $("err").textContent = r.error;
  sheet.querySelectorAll("[data-act=preset]").forEach((b) => b.setAttribute("aria-pressed", db.presets[b.dataset.k].join() === draft.start + "," + draft.end));
  return r;
}
sheet.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "askTime") { ask.touched = true; ask.t = okTime(t.value.slice(0, 5)) ? nearest(t.value.slice(0, 5)) : null; drawAsk(true); return; }
  if (t.dataset.preset) {
    const p = db.presets[t.dataset.preset];
    if (okTime(t.value)) { p[+t.dataset.n] = t.value; save(); }
    return;
  }
  if (!draft) return;
  draft.touched = true;
  if (t.id === "fDate") draft.date = t.value;
  else if (t.id === "fStart") draft.start = t.value.slice(0, 5);
  else if (t.id === "fEnd") draft.end = t.value.slice(0, 5);
  else if (t.id === "fNote") { draft.note = t.value; return; }
  else if (t.dataset.f) draft.breaks[+t.dataset.i][t.dataset.f] = t.value.slice(0, 5);
  updateDraft();
});

function openMonths() {
  const set = [...new Set([monthStart(Date.now()), ...db.shifts.map((s) => monthStart(s.start))])].sort((a, b) => b - a);
  let year = null;
  openSheet(topBar("Tous les mois") + set.map((m) => {
    const t = total(inMonth(m)), y = new Date(m).getFullYear(), head = y !== year ? `<h3>${y}</h3>` : "";
    year = y;
    return `${head}<button class="box row" style="width:100%;text-align:left;padding-right:16px" data-act="pickmonth" data-t="${m}"><span class="lab">${cap(fdate(m, { month: "long" }))}<small>${plural(t.n, "garde")}</small></span><b class="num">${dur(t.work)}</b></button>`;
  }).join(""));
}

const SKINS = { aube: "Aube", lavande: "Lavande", ocean: "Océan", foret: "Forêt", corail: "Corail", rose: "Rose", graphite: "Graphite", nuit: "Nuit" };
const skin = () => document.documentElement.dataset.skin || "aube";
function setSkin(k) {
  document.documentElement.dataset.skin = k;
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", getComputedStyle(document.documentElement).getPropertyValue("--sky1").trim());
}
function openSettings() {
  const p = (k, name) => `<div class="row"><span class="lab">${name}</span><span class="pair"><input type="time" id="p${k}0" data-preset="${k}" data-n="0" value="${db.presets[k][0]}" aria-label="Début, ${name}">à<input type="time" id="p${k}1" data-preset="${k}" data-n="1" value="${db.presets[k][1]}" aria-label="Fin, ${name}"></span></div>`;
  openSheet(topBar("Réglages") + `<h3>Thème</h3><div class="skins">${Object.entries(SKINS).map(([k, n]) => `<button data-act="skin" data-k="${k}" aria-pressed="${k === skin()}"><i data-skin="${k}"></i>${n}</button>`).join("")}</div>
    <h3>Horaires proposés</h3><div class="box">${p("nuit", "Nuit")}${p("pnuit", "Pause de nuit")}${p("jour", "Jour")}${p("pjour", "Pause de jour")}</div>
    <h3>Sauvegarde</h3>` + (DEMO ? `<p class="hint">Sauvegarde, restauration et export tableur fonctionnent dans l'appli installée, pas dans cet aperçu.</p>` :
    `<div class="box"><div class="row"><button class="link" data-act="backup">Sauvegarder mes heures</button></div>
      <div class="row"><button class="link" data-act="restore">Restaurer une sauvegarde</button></div>
      <div class="row"><button class="link" data-act="csv">Exporter en tableur (CSV)</button></div></div>
    <p class="hint">${db.lastBackup ? `Dernière sauvegarde le ${fdate(db.lastBackup, { day: "numeric", month: "long", year: "numeric" })}.` : "Aucune sauvegarde pour l'instant."} Tes heures restent sur ce téléphone : si tu supprimes l'appli, elles partent avec. Range la sauvegarde dans Fichiers (iCloud Drive).</p>`) +
    `<h3>Calcul</h3><p class="hint">Travail = amplitude moins les pauses. Une garde de nuit compte en entier dans la semaine et le mois où elle commence.</p>`);
}

/* ---------- Sauvegarde, restauration, export ---------- */
async function deliver(name, type, text) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e.name === "AbortError") return false; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
async function backup() {
  const at = Date.now();
  if (!await deliver(`mes-heures-${ymd(at)}.json`, "application/json", JSON.stringify({ app: "mes-heures", ...db, lastBackup: at }, null, 1))) return;
  db.lastBackup = at; save(); closeSheet(); render(); toast("Sauvegarde créée");
}
function csv() {
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`, d = (t) => fdate(t, { day: "2-digit", month: "2-digit", year: "numeric" });
  const hhmm = (ms) => { const m = Math.round(ms / MIN); return pad(Math.floor(m / 60)) + ":" + pad(m % 60); };
  const rows = db.shifts.filter((s) => s.end !== null).map((s) => {
    const c = calc(s);
    return [d(s.start), hm(s.start), d(s.end), hm(s.end), hhmm(c.amp), hhmm(c.pause), hhmm(c.work), s.breaks.map((b) => hm(b.start) + "-" + hm(b.end)).join(" / "), s.note].map(q).join(";");
  });
  if (!rows.length) return toastAfter("Aucune garde terminée à exporter");
  return deliver(`mes-heures-${ymd(Date.now())}.csv`, "text/csv", "\ufeff" + ["Date début;Début;Date fin;Fin;Amplitude;Pauses;Travail;Détail des pauses;Note", ...rows].join("\r\n"));
}
const toastAfter = (m) => { closeSheet(); toast(m); };
$("restoreFile").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  let data;
  try { data = JSON.parse(await f.text()); } catch (_) {}
  if (data?.app !== "mes-heures" || !Array.isArray(data.shifts)) return toastAfter("Ce fichier n'est pas une sauvegarde de Mes heures");
  const inc = clean(data), have = new Set(db.shifts.map((s) => s.id));
  const add = inc.shifts.filter((s) => !have.has(s.id) && !(s.end === null && live()) && !db.shifts.some((o) => s.start < calc(o).end && o.start < calc(s).end));
  closeSheet();
  if (!add.length) return toast("Toutes ces gardes sont déjà là");
  change(add.length > 1 ? `${add.length} gardes restaurées` : "1 garde restaurée", () => { if (!db.shifts.length) db.presets = inc.presets; db.shifts.push(...add); loadProblem = false; });
});

/* ---------- Actions ---------- */
const actions = {
  tab: (b) => setTab(b.dataset.tab),
  start() {
    const t = nowMin();
    // Garde saisie à l'avance qui commence bientôt, ou commencée depuis moins de la moitié : la vraie la remplace
    const plan = db.shifts.find((s) => s.end > t && s.start <= t + 3 * HOUR && t - s.start < s.end - t);
    const o = db.shifts.find((s) => s !== plan && s.start <= t && t < s.end);
    if (o) return toast(`Une garde est déjà notée jusqu'à ${hm(o.end)}`);
    change(`Garde commencée à ${hm(t)}${plan ? `, remplace celle prévue à ${hm(plan.start)}` : ""}`, () => {
      if (plan) db.shifts.splice(db.shifts.indexOf(plan), 1);
      db.shifts.push({ id: plan?.id || uid(), start: t, end: null, breaks: [], note: plan?.note || "" });
    });
  },
  pause: () => openAsk("pause"),
  resume: () => openAsk("resume"),
  step(b) { ask.t = (ask.t ?? nowMin()) + +b.dataset.n * MIN; ask.touched = true; drawAsk(); },
  askok() {
    drawAsk();
    if (ask.err) return;
    const { t, kind } = ask, s = live();
    closeSheet();
    change((kind === "pause" ? "Pause à " : "Reprise à ") + hm(t), () => { if (kind === "pause") s.breaks.push({ start: t, end: null }); else openBreak(s).end = t; });
  },
  dropbreak() { const s = live(); closeSheet(); change("Pause annulée", () => { s.breaks = s.breaks.filter((b) => b.end !== null); }); },
  stop() {
    const s = live(), t = nowMin();
    if (!s) return;
    if (t - s.start >= DAY) return openEdit(s); // oubliée : on demande la vraie heure de fin
    if (t <= s.start) return change("Garde annulée", () => db.shifts.splice(db.shifts.indexOf(s), 1));
    change(`Garde terminée, ${dur(calc(s).work)} de travail`, () => { s.breaks = s.breaks.filter((b) => b.start < t).map((b) => ({ start: b.start, end: Math.min(b.end ?? t, t) })); s.end = t; });
  },
  add: () => openEdit(null),
  edit(b) { const s = db.shifts.find((x) => x.id === b.dataset.id); if (s) openEdit(s); },
  close: closeSheet,
  preset(b) { [draft.start, draft.end] = db.presets[b.dataset.k]; $("fStart").value = draft.start; $("fEnd").value = draft.end; updateDraft(); },
  addbreak() { draft.breaks.push(nextBreak()); draft.touched = true; drawBreaks(); updateDraft(); },
  delbreak(b) { draft.breaks.splice(+b.dataset.i, 1); drawBreaks(); updateDraft(); },
  saveshift() {
    const r = updateDraft(true);
    if (!r.shift) return $("err").scrollIntoView({ block: "center" });
    const i = db.shifts.findIndex((s) => s.id === r.shift.id);
    if (tab === "history") month = monthStart(r.shift.start);
    closeSheet();
    change(i < 0 ? "Garde ajoutée" : "Horaires enregistrés", () => { if (i < 0) db.shifts.push(r.shift); else db.shifts[i] = r.shift; });
  },
  delete() { const id = draft.id; closeSheet(); change("Garde supprimée", () => { db.shifts = db.shifts.filter((s) => s.id !== id); }); },
  month(b) { month = addMonths(month, +b.dataset.n); renderHistory(); },
  months: openMonths,
  pickmonth(b) { month = +b.dataset.t; closeSheet(); scrollTo(0, 0); },
  gomonth() { month = monthStart(Date.now()); setTab("history"); },
  settings: openSettings,
  skin(b) {
    setSkin(b.dataset.k);
    if (!DEMO) try { localStorage.setItem("heures:theme", b.dataset.k); } catch (_) {}
    sheet.querySelectorAll("[data-act=skin]").forEach((x) => x.setAttribute("aria-pressed", x === b));
  },
  backup, csv,
  restore: () => $("restoreFile").click(),
  toast() { $("toast").hidden = true; toastFn?.(); }
};
document.addEventListener("click", (e) => { const b = e.target.closest("[data-act]"); if (b) actions[b.dataset.act](b); });

/* Contour de sélection : utile au clavier, gênant au doigt */
addEventListener("keydown", (e) => { if (e.key === "Tab") document.documentElement.classList.add("kb"); }, true);
addEventListener("pointerdown", () => document.documentElement.classList.remove("kb"), true);

/* ---------- Démarrage ---------- */
setSkin(SKINS[skin()] ? skin() : "aube");
let db = load(), tab = "home", month = monthStart(Date.now());
setTab("home");
let lastMin = nowMin();
const tick = () => { if (nowMin() !== lastMin) { lastMin = nowMin(); if (ask && sheet.open) drawAsk(true), ask.touched || ($("askTime").value = hm(ask.t)); else if (!sheet.open) render(); } };
setInterval(tick, 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
if (!DEMO) {
  addEventListener("storage", (e) => { if (e.key === KEY && !sheet.open) { db = load(); render(); } });
  navigator.storage?.persist?.().catch(() => {});
  if ("serviceWorker" in navigator) {
    // Mises à jour automatiques : vérifiées à chaque retour dans l'appli, appliquées dès qu'aucun menu n'est ouvert
    let known = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!known) { known = true; return; }
      if (sheet.open) sheet.addEventListener("close", () => location.reload(), { once: true }); else location.reload();
    });
    navigator.serviceWorker.register("sw.js").then((reg) => document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); })).catch(() => {});
  }
}
}
