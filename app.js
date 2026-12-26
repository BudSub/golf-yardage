import * as g from './golf.js';
import * as plan from './plan.js';
import { DEFAULT_BAG } from './bag.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const KEY = 'golf-gps-v1';
const clone = (o) => JSON.parse(JSON.stringify(o));

const fresh = () => ({
  courseId: 'crosland-heath', courses: {}, edits: {}, scores: {}, driver: {},
  bag: clone(DEFAULT_BAG), wind: { dir: 'none', strength: 'light' }, windPct: { ...g.DEFAULT_WIND },
  competition: false, hole: 0,
  favs: [80, 115, 125], removed: [], goLimit: 210, shots: [], pending: null,
});
let state = fresh();
try { state = { ...state, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* start clean */ }
let saveFailed = false;
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); saveFailed = false; }
  catch { saveFailed = true; }
}

const builtIn = {};
let tab = 'play';
let fix = null;          // { p, accuracy, time }
let gpsError = '';
let started = false;     // hole chosen from GPS or by hand
let visited = false;
let suggest = null;
let target = null;       // lay-up number picked by hand, null = app chooses
let teeSetAt = null;     // where you were when you chose Tee or Fairway by hand
let pocket = false;      // big black glance screen
let teeOverride = null;  // null = work it out from GPS

/* ---------- course ---------- */
const allCourses = () => ({ ...builtIn, ...state.courses });
const course = () => allCourses()[state.courseId] || Object.values(allCourses())[0];
const editsFor = () => (state.edits[course().id] ||= {});
const holes = () => course().holes.map((h) => ({ ...h, ...(editsFor()[h.n] || {}) }));
const scores = () => (state.scores[course().id] ||= {});

function goTo(i) {
  state.hole = (i + holes().length) % holes().length;
  visited = false; suggest = null; teeOverride = null; target = null; started = true;
  save(); render();
}

/* ---------- GPS ---------- */
let watch = null;
function startGps() {
  if (!navigator.geolocation) { gpsError = 'This browser has no GPS access.'; return render(); }
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = navigator.geolocation.watchPosition(onFix, onGpsError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}
function onFix(r) {
  gpsError = '';
  fix = { p: [r.coords.latitude, r.coords.longitude], accuracy: r.coords.accuracy * 1.09361, time: Date.now() };
  // A Tee/Fairway choice made by hand only holds for that shot.
  if (teeOverride !== null && teeSetAt && g.yards(fix.p, teeSetAt) > 40) teeOverride = null;
  if (atCourse() && fix.accuracy < 40) {
    const hs = holes();
    if (!started) { state.hole = g.nearestHole(fix.p, hs) ?? state.hole; started = true; }
    const t = g.trackHole(fix.p, hs, state.hole, visited);
    if (t.hole !== state.hole) { state.hole = t.hole; teeOverride = null; target = null; save(); }
    visited = t.visited; suggest = t.suggest;
  }
  if (tab === 'play') render();
}
function onGpsError(e) {
  if (e.code !== 1 && fix && !stale()) return; // a brief gap, the last position is still good
  gpsError = e.code === 1
    ? 'Location is off for this app. Turn it on in iPhone Settings, Privacy & Security, Location Services, then tap Retry.'
    : 'No GPS yet. Stand in the open. With no phone signal the first fix can take a minute or so.';
  if (tab === 'play') render();
}
const stale = () => fix && Date.now() - fix.time > 20000;
const atCourse = () => fix && holes().some((h) => g.offLine(fix.p, h) < 600);

let lock = null;
async function keepAwake() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
  try { lock = await navigator.wakeLock.request('screen'); } catch { /* phone may refuse, e.g. low power */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { keepAwake(); startGps(); }
});
document.addEventListener('click', keepAwake);

/* ---------- play ---------- */
const n0 = (v) => (v == null ? '–' : Math.round(v));

function clubText(s) {
  if (!s) return ['No suggestion', ''];
  if (s.kind === 'chip') return ['Chip or pitch', `${n0(s.plays)} yards`];
  if (s.kind === 'part') return [`${s.club}, part swing`, `About ${s.percent}% of your full distance`];
  if (s.kind === 'far')
    return [s.club, s.left > 0 ? `Out of reach. Leaves about ${s.left} yards in a straight line` : 'Should reach'];
  const o = Math.round(s.offset);
  const where = Math.abs(o) < 3 ? 'Finishes about middle' : `Finishes ${Math.abs(o)} ${o > 0 ? 'past' : 'short of'} middle`;
  return [s.club, s.onGreen ? where : `${where}, may miss the green`];
}

function drawing(h, me, aim) {
  const m = g.middleOf(h), t = g.teeOf(h);
  if (!m || !t) return '';
  const [mx, my] = g.toXY(m, t), len = Math.hypot(mx, my) || 1;
  // turn the hole so the green is at the top
  const f = (p) => { const [x, y] = g.toXY(p, t); return [(x * my - y * mx) / len, -(x * mx + y * my) / len]; };
  const all = [...(h.line || [t, m]), ...(h.green || []), ...(h.bunkers || []).flat(), ...(me ? [me] : [])].map(f);
  const xs = all.map((a) => a[0]), ys = all.map((a) => a[1]), pad = 22;
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  const w = Math.max(...xs) + pad - x0, hh = Math.max(...ys) + pad - y0;
  const u = Math.max(w / 340, hh / 300); // yards per screen pixel
  const poly = (ps) => ps.map((p) => f(p).map((v) => v.toFixed(1)).join()).join(' ');
  const dot = (p, r, c) => { const [x, y] = f(p); return `<circle cx="${x}" cy="${y}" r="${r * u}" ${c}/>`; };
  return `<svg class="drawing" viewBox="${x0} ${y0} ${w} ${hh}" role="img" aria-label="Hole ${h.n} from above, green at the top">
    <polyline points="${poly(h.line || [t, m])}" fill="none" stroke="#a9c49a" stroke-width="${22 * u}" stroke-linejoin="round" stroke-linecap="round"/>
    ${h.green ? `<polygon points="${poly(h.green)}" fill="#0f5a2e"/>` : dot(m, 8, 'fill="#0f5a2e"')}
    ${(h.bunkers || []).map((b) => `<polygon points="${poly(b)}" fill="#fff3c9" stroke="#8a6d1f" stroke-width="${u}"/>`).join('')}
    ${dot(t, 5, 'fill="#10180f"')}
    ${aim ? dot(aim, 11, `fill="none" stroke="#c22f0c" stroke-width="${3 * u}"`) + dot(aim, 3, 'fill="#c22f0c"') : ''}
    ${me ? dot(me, 8, `fill="#1767d2" stroke="#fff" stroke-width="${3 * u}"`) : ''}
  </svg>`;
}

function layPanel(lay, s, green, favs) {
  const [o, alt] = lay.options;
  const say = (x) => `${esc(x.club)}, about ${n0(x.goes)} yards${x.bunker ? '. Bunker close to this spot' : ''}`;
  const head = lay.reached ? `Leave ${o.favourite}` : 'Move it up';
  const body = lay.reached ? `${say(o)}. Should leave ${n0(o.leaves)}.` : `${say(o)}. Leaves ${n0(o.leaves)}, as ${target ? 'that number isn’t' : 'none of your numbers are'} in reach yet.`;
  const go = s && s.kind === 'full' && s.onGreen ? `Going for it: ${esc(s.club)}, ${n0(green.middle)} to the middle.` : '';
  return `<div class="club"><b>${head}</b>${body}</div>
    ${alt ? `<p>Or leave ${alt.favourite}: ${say(alt)}.</p>` : ''}${go ? `<p>${go}</p>` : ''}
    <div class="seg" role="group" aria-label="Distance to leave"><button data-target="" aria-pressed="${target === null}">Best</button>${favs.map((f) => `<button data-target="${f.yards}" aria-pressed="${target === f.yards}">${f.yards}</button>`).join('')}</div>`;
}

/** One tap before an approach, one tap after. This is what the app learns from. */
function shotLog(h, live, green, tee) {
  const w = state.pending;
  if (w) return `<h2>How did the ${w.yards} yard shot finish?</h2><div class="seg"><button data-result="close">Close</button><button data-result="green">On green</button><button data-result="miss">Missed</button><button data-result="">Cancel</button></div>`;
  if (!live || !green || green.onGreen || (tee && !plan.isPar3(h)) || green.middle < 30 || green.middle > state.goLimit || stale() || fix.accuracy > 25) return '';
  return `<button class="main" style="width:100%" data-act="log">Hitting at the green from here</button>`;
}

function stepper(id, value, label) {
  return `<div class="step" role="group" aria-label="${label}"><button data-step="${id}" data-by="-1" aria-label="Less">−</button><output>${value ?? '–'}</output><button data-step="${id}" data-by="1" aria-label="More">+</button></div>`;
}

/** Everything the Play screen and pocket view need to know right now. */
function situation() {
  const hs = holes(), h = hs[state.hole] || hs[0];
  const live = atCourse();
  const from = live ? fix.p : g.teeOf(h);
  const green = from ? g.greenYards(from, h) : null;
  const tee = teeOverride ?? (live ? g.onTee(fix.p, h) : true);
  const drv = state.bag.find((c) => c.driver);
  const drvYards = state.driver[`${course().id}:${h.n}`] ?? drv?.yards;
  const s = state.competition ? null
    : g.suggestClub({ green, clubs: state.bag, wind: state.wind, windPct: state.windPct, tee, driverYards: drvYards });
  const [club, note] = clubText(s);
  const favs = plan.favourites(state.favs, state.shots, state.removed);
  const lay = state.competition || !from || green?.onGreen ? null
    : plan.planShot({ p: from, h, clubs: state.bag, favs, tee, driverYards: drvYards, goLimit: state.goLimit, wind: state.wind, windPct: state.windPct, target });
  const usesDriver = lay ? lay.options.some((o) => o.driver) : s?.driver;
  return { hs, h, live, from, green, tee, drvYards, s, club, note, favs, lay, usesDriver };
}

function renderPlay() {
  const { hs, h, live, from, green, tee, drvYards, s, club, note, favs, lay, usesDriver } = situation();
  let status;
  if (gpsError) status = `<span class="warn">${esc(gpsError)}</span> <button data-act="gps">Retry</button>`;
  else if (!fix) status = 'Finding you…';
  else if (stale()) status = '<span class="warn">GPS has stopped updating. Yardage may be old.</span>';
  else if (!live) status = 'You’re not at the course. Showing distances from the tee.';
  else if (fix.accuracy > 25) status = `<span class="warn">Weak GPS: within ${n0(fix.accuracy)} yards</span>`;
  else status = `GPS within ${n0(fix.accuracy)} yards`;

  const facts = [h.par && `Par ${h.par}`, h.si && `SI ${h.si}`, h.yards && `${h.yards} yards`].filter(Boolean).join(' · ');
  const sc = scores()[h.n] || {};
  const bunkers = from ? g.bunkersAhead(from, h).slice(0, 4) : [];
  const windBtn = (dir, text) => `<button data-wind="${dir}" aria-pressed="${state.wind.dir === dir}">${text}</button>`;

  $('#play').innerHTML = `
    <div class="row between">
      <button class="hole-nav" data-act="prev" aria-label="Previous hole">‹</button>
      <div class="hole grow"><b>Hole ${h.n}</b><span class="soft">${facts || esc(course().name)}</span></div>
      <button class="hole-nav" data-act="next" aria-label="Next hole">›</button>
    </div>
    <div class="status soft" role="status">${status}</div>
    <button style="width:100%" data-act="pocket">Pocket view</button>
    ${live && suggest !== null ? `<button class="main" style="width:100%" data-act="switch">Looks like you’re on hole ${hs[suggest].n}. Switch?</button>` : ''}
    ${saveFailed ? '<p class="warn">Your phone is not saving scores. Check private browsing is off.</p>' : ''}
    ${green
      ? `<div class="dist"><div><span>Front</span><b>${n0(green.front)}</b></div><div class="mid"><span>${green.onGreen ? 'On the green' : 'Middle'}</span><b>${n0(green.middle)}</b></div><div><span>Back</span><b>${n0(green.back)}</b></div></div>`
      : '<p>This hole has no green marked yet. Add it on the Course screen.</p>'}
    ${state.competition
      ? '<p class="soft">Competition mode is on, so club and wind advice is hidden.</p>'
      : `${lay ? layPanel(lay, s, green, favs) : green && !green.onGreen ? `<div class="club"><b>${esc(club)}</b>${esc(note)}${s && Math.abs(s.plays - green.middle) >= 1 ? `. Plays ${n0(s.plays)}` : ''}</div>` : ''}
        ${usesDriver ? `<div class="row between"><span>Driver on this hole</span>${stepper('driver', drvYards, 'Driver yards on this hole')}</div>` : ''}
        <div class="row between"><span>Hitting from</span><div class="seg" style="flex:0 0 210px"><button data-tee="1" aria-pressed="${tee}">Tee</button><button data-tee="0" aria-pressed="${!tee}">Fairway</button></div></div>
        <div class="seg" role="group" aria-label="Wind">${windBtn('none', 'No wind')}${windBtn('into', 'Into')}${windBtn('help', 'Helping')}${windBtn('across', 'Across')}</div>
        ${['into', 'help'].includes(state.wind.dir) ? `<div class="seg" role="group" aria-label="Wind strength"><button data-strength="light" aria-pressed="${state.wind.strength === 'light'}">Light</button><button data-strength="strong" aria-pressed="${state.wind.strength === 'strong'}">Strong</button></div>` : ''}
        ${state.wind.dir === 'across' ? '<p class="soft">Across doesn’t change the club. Aim to allow for it.</p>' : ''}`}
    ${drawing(h, live ? fix.p : null, lay?.options[0].at)}
    ${shotLog(h, live, green, tee)}
    ${bunkers.length ? `<h2>Bunkers ahead</h2><table><tr><th>Side</th><th>To reach</th><th>To carry</th></tr>${bunkers.map((b) => `<tr><td>${b.side}</td><td>${n0(b.reach)}</td><td>${n0(b.carry)}</td></tr>`).join('')}</table>` : ''}
    <h2>Score</h2>
    <div class="row between"><span>Strokes</span>${stepper('strokes', sc.strokes, 'Strokes')}</div>
    <div class="row between" style="margin-top:8px"><span>Putts</span>${stepper('putts', sc.putts, 'Putts')}</div>`;
}

$('#play').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset, h = holes()[state.hole];
  if (d.act === 'prev') return goTo(state.hole - 1);
  if (d.act === 'next') return goTo(state.hole + 1);
  if (d.act === 'switch') return goTo(suggest);
  if (d.act === 'pocket') { pocket = true; keepAwake(); return render(); }
  if (d.act === 'gps') { gpsError = ''; startGps(); }
  if (d.act === 'log' && fix) state.pending = { yards: Math.round(g.greenYards(fix.p, h).middle) };
  if ('result' in d) {
    if (d.result && state.pending) state.shots.push({ yards: state.pending.yards, result: d.result, date: new Date().toISOString().slice(0, 10) });
    state.pending = null;
  }
  if ('target' in d) target = d.target ? Number(d.target) : null;
  if (d.wind) state.wind.dir = d.wind;
  if (d.strength) state.wind.strength = d.strength;
  if (d.tee) { teeOverride = d.tee === '1'; teeSetAt = fix?.p || null; }
  if (d.step) {
    const by = Number(d.by);
    if (d.step === 'driver') {
      const k = `${course().id}:${h.n}`;
      const now = state.driver[k] ?? state.bag.find((c) => c.driver).yards;
      state.driver[k] = Math.max(100, Math.min(400, now + by * 5));
    } else {
      const sc = (scores()[h.n] ||= {});
      const start = d.step === 'strokes' ? (h.par || 4) : 2;
      const v = sc[d.step] == null ? (by > 0 ? start : null) : sc[d.step] + by;
      sc[d.step] = v == null || v < (d.step === 'strokes' ? 1 : 0) ? null : v;
    }
  }
  save(); render();
});

/* ---------- pocket view ---------- */
function renderPocket() {
  const { hs, h, live, green, s, club, lay } = situation();
  let warn = '';
  if (gpsError) warn = 'GPS problem. Exit to fix it.';
  else if (!fix) warn = 'Finding you…';
  else if (stale()) warn = 'Yardage may be old';
  else if (!live) warn = 'Not at the course. From the tee.';
  else if (fix.accuracy > 25) warn = `Weak GPS, within ${n0(fix.accuracy)} yards`;
  else if (suggest !== null) warn = `On hole ${hs[suggest].n}? Exit to switch.`;
  const o = lay?.options[0];
  let head = '', sub = '';
  if (o) { head = lay.reached ? `Leave ${o.favourite}` : 'Move it up'; sub = `${o.club}, ${n0(o.goes)}`; }
  else if (green?.onGreen) head = 'On the green';
  else if (s) { head = club; sub = Math.abs(s.plays - green.middle) >= 1 ? `Plays ${n0(s.plays)}` : ''; }
  $('#pocket-info').innerHTML = `
    <div class="p-hole">Hole ${h.n}${h.par ? ` <span>Par ${h.par}</span>` : ''}</div>
    <div class="p-warn" role="status">${esc(warn)}</div>
    <div class="p-mid">${green ? n0(green.middle) : '–'}</div>
    <div class="p-ends"><span>Front <b>${n0(green?.front)}</b></span><span>Back <b>${n0(green?.back)}</b></span></div>
    <div class="p-head">${esc(head)}</div><div class="p-sub">${esc(sub)}</div>`;
}
// Only a full press and hold on the button leaves, so a brush against your pocket does nothing.
const HOLD = 1200;
let holding = null;
const exit = $('#pocket-exit');
const stopHold = () => { clearTimeout(holding); holding = null; exit.classList.remove('holding'); };
const leavePocket = () => { stopHold(); pocket = false; render(); };
exit.addEventListener('pointerdown', () => { stopHold(); exit.classList.add('holding'); holding = setTimeout(leavePocket, HOLD); });
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) exit.addEventListener(ev, stopHold);
exit.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.repeat) leavePocket(); });
$('#pocket').addEventListener('contextmenu', (e) => e.preventDefault());

/* ---------- card ---------- */
const renderCard = () => { $('#card').innerHTML = cardHtml(); };
function cardHtml() {
  const hs = holes(), sc = scores();
  const sum = (list, f) => list.reduce((a, h) => a + (f(h) || 0), 0);
  const total = (name, list) => `<tr><th>${name}</th><th>${list.every((h) => h.par) ? sum(list, (h) => h.par) : '–'}</th><th data-total="${name}">${sum(list, (h) => sc[h.n]?.strokes) || '–'}</th><th>${sum(list, (h) => sc[h.n]?.putts) || '–'}</th></tr>`;
  const row = (h) => `<tr><td>${h.n}</td><td>${h.par || '–'}</td>${['strokes', 'putts'].map((k) => `<td><input inputmode="numeric" data-score="${k}" data-n="${h.n}" aria-label="Hole ${h.n} ${k}" value="${sc[h.n]?.[k] ?? ''}"></td>`).join('')}</tr>`;
  const done = hs.filter((h) => sc[h.n]?.strokes && h.par);
  const diff = sum(done, (h) => sc[h.n].strokes - h.par);
  return `<h1>Scorecard</h1><p class="soft">${esc(course().name)}${done.length ? ` · ${diff === 0 ? 'level par' : diff > 0 ? `${diff} over par` : `${-diff} under par`} after ${done.length}` : ''}</p>
    <table><tr><th>Hole</th><th>Par</th><th>Strokes</th><th>Putts</th></tr>
    ${hs.slice(0, 9).map(row).join('')}${total('Out', hs.slice(0, 9))}${hs.length > 9 ? hs.slice(9).map(row).join('') + total('In', hs.slice(9)) + total('Total', hs) : ''}</table>
    <p><button data-act="clear">Start a new round</button></p>`;
}
$('#card').addEventListener('change', (e) => {
  const d = e.target.dataset; if (!d.score) return;
  const v = parseInt(e.target.value, 10);
  (scores()[d.n] ||= {})[d.score] = v >= 0 && v < 30 ? v : null;
  save();
  e.target.value = scores()[d.n][d.score] ?? '';
  // Refresh totals only: a full redraw here would close the keyboard and lose the next tap.
  const next = document.createElement('div');
  next.innerHTML = cardHtml();
  const now = $('#card').querySelectorAll('th, p.soft');
  next.querySelectorAll('th, p.soft').forEach((n, i) => { now[i].innerHTML = n.innerHTML; });
});
$('#card').addEventListener('click', (e) => {
  if (e.target.dataset.act !== 'clear' || !confirm('Clear this scorecard?')) return;
  state.scores[course().id] = {}; started = false; state.hole = 0; visited = false; save(); render();
});

/* ---------- bag ---------- */
const favList = () => plan.favourites(state.favs, state.shots, state.removed).map((f) => `<div class="row between" style="margin-bottom:8px"><span><b>${f.yards}</b> <span class="soft">${f.learned ? 'Learned. ' : ''}${f.n ? `${Math.round(f.onGreen * 100)}% on the green from ${f.n} shot${f.n === 1 ? '' : 's'}` : 'No shots recorded yet'}</span></span><button data-delfav="${f.yards}" data-learned="${f.learned ? 1 : ''}" aria-label="Remove ${f.yards}">×</button></div>`).join('');

function renderBag() {
  const pct = [['intoLight', 'Light, into'], ['intoStrong', 'Strong, into'], ['helpLight', 'Light, helping'], ['helpStrong', 'Strong, helping']];
  $('#bag').innerHTML = `<h1>Your bag</h1><p class="soft">Carry distances in yards. The driver is your usual total, and you can change it hole by hole on the Play screen.</p>
    ${state.bag.map((c, i) => `<div class="bag-row"><input data-club="${i}" data-k="name" aria-label="Club name" value="${esc(c.name)}"><input data-club="${i}" data-k="yards" inputmode="numeric" aria-label="${esc(c.name)} yards" value="${c.yards || ''}"><button data-del="${i}" aria-label="Remove ${esc(c.name)}">×</button></div>`).join('')}
    <button data-act="add">Add a club</button>
    <h2>Favourite distances</h2><p class="soft">When the green is too far, the app plans to leave you one of these. It learns from how your approach shots finish, and needs at least 5 shots from around a distance before that changes anything.</p>
    ${favList()}
    <div class="row"><input id="newfav" inputmode="numeric" placeholder="Yards" aria-label="New favourite distance" style="width:110px"><button data-act="addfav">Add distance</button></div>
    <label class="field">Go for the green inside<input data-limit="1" inputmode="numeric" value="${state.goLimit}"></label>
    <p class="soft">${state.shots.length} approach shots recorded.${state.shots.length ? ' <button data-act="undoshot">Remove the last one</button>' : ''}</p>
    <h2>Wind allowance</h2><p class="soft">Starting estimates, as a percentage of the distance. Adjust them as you learn what your ball does.</p>
    ${pct.map(([k, l]) => `<label class="field">${l}<input data-pct="${k}" inputmode="decimal" value="${state.windPct[k]}"></label>`).join('')}
    <h2>Competition mode</h2><p class="soft">Hides club and wind advice, which the Rules of Golf don’t allow in competitions or handicap rounds. Yardages stay on.</p>
    <button data-act="comp" aria-pressed="${state.competition}">${state.competition ? 'On' : 'Off'}</button>`;
}
$('#bag').addEventListener('change', (e) => {
  const d = e.target.dataset, v = e.target.value.trim();
  if (d.club) {
    const c = state.bag[d.club];
    if (d.k === 'name') c.name = v || c.name;
    else { const y = parseInt(v, 10); if (y > 0 && y < 450) c.yards = y; }
    if (!c.driver) c.wedge = c.yards <= 125;
  }
  if (d.limit) { const y = parseInt(v, 10); if (y >= 50 && y <= 350) state.goLimit = y; }
  if (d.pct) { const p = parseFloat(v); if (p >= 0 && p <= 50) state.windPct[d.pct] = p; }
  save();
  // Show what was kept, without a redraw that would lose the next tap.
  if (d.club) e.target.value = state.bag[d.club][d.k] || '';
  if (d.limit) e.target.value = state.goLimit;
  if (d.pct) e.target.value = state.windPct[d.pct];
});
$('#bag').addEventListener('click', (e) => {
  const d = e.target.dataset;
  if (d.del) { if (!confirm(`Remove ${state.bag[d.del].name}?`)) return; state.bag.splice(d.del, 1); }
  else if (d.delfav) { const y = Number(d.delfav); target = null; if (d.learned) state.removed.push(y); else state.favs = state.favs.filter((v) => v !== y); }
  else if (d.act === 'addfav') {
    const y = parseInt($('#newfav').value, 10); if (!(y >= 30 && y <= 250)) return;
    if (!state.favs.includes(y)) state.favs.push(y);
    state.removed = state.removed.filter((v) => Math.abs(v - y) >= 10);
  }
  else if (d.act === 'undoshot') { if (!confirm('Remove the last recorded shot?')) return; state.shots.pop(); }
  else if (d.act === 'add') state.bag.push({ name: 'New club', yards: 0 });
  else if (d.act === 'comp') state.competition = !state.competition;
  else return;
  save(); render();
});

/* ---------- course setup ---------- */
let map = null, layer = null, mark = 'tee', shownHole = null;
const MARKS = { tee: 'Tee', front: 'Front', middle: 'Middle', back: 'Back' };

function setPoint(p) {
  const h = holes()[state.hole];
  (editsFor()[h.n] ||= {})[mark] = p.map((v) => +v.toFixed(7));
  save(); render();
}

function renderSetup() {
  const hs = holes(), h = hs[state.hole], cs = Object.values(allCourses());
  $('#setup-top').innerHTML = `
    <label class="field">Course<select data-pick="course">${cs.map((c) => `<option value="${esc(c.id)}" ${c.id === course().id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <label class="field">Hole<select data-pick="hole">${hs.map((o, i) => `<option value="${i}" ${i === state.hole ? 'selected' : ''}>${o.n}${g.middleOf(o) ? '' : ' (not marked)'}</option>`).join('')}</select></label>
    <p class="soft">Choose a point, then tap the map where it is.</p>
    <div class="seg">${Object.entries(MARKS).map(([k, l]) => `<button data-mark="${k}" aria-pressed="${mark === k}">${l}</button>`).join('')}</div>`;
  $('#setup-bottom').innerHTML = `
    <div class="row wrap"><button data-act="here" ${fix ? '' : 'disabled'}>Use where I’m standing</button><button data-act="undo" ${editsFor()[h.n] ? '' : 'disabled'}>Undo changes to hole ${h.n}</button></div>
    <h2>Hole ${h.n} from the scorecard</h2>
    ${[['par', 'Par'], ['si', 'Stroke index'], ['yards', 'Yards']].map(([k, l]) => `<label class="field">${l}<input data-info="${k}" inputmode="numeric" value="${h[k] ?? ''}"></label>`).join('')}
    <h2>Courses</h2>
    <div class="row wrap"><button data-act="new">Add a blank course</button><button data-act="export">Save course file</button><button data-act="import">Load course file</button>
    <input type="file" accept=".json,application/json" hidden></div>
    <p class="soft">${esc(course().source || '')}</p>`;
  if (typeof L === 'undefined') { $('#map').textContent = 'The map did not load.'; return; }
  if (!map) {
    map = L.map('map');
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 20, maxNativeZoom: 18, attribution: 'Imagery © Esri and its data providers',
    }).addTo(map);
    layer = L.layerGroup().addTo(map);
    map.on('click', (e) => setPoint([e.latlng.lat, e.latlng.lng]));
  }
  layer.clearLayers();
  const pts = [];
  if (h.green) { L.polygon(h.green, { color: '#fff', weight: 2, interactive: false }).addTo(layer); pts.push(...h.green); }
  for (const [k, p] of [['tee', g.teeOf(h)], ['front', h.front], ['middle', g.middleOf(h)], ['back', h.back]]) {
    if (!p) continue;
    pts.push(p);
    L.circleMarker(p, { radius: 7, color: '#fff', weight: 2, fillColor: k === 'tee' ? '#10180f' : '#d23c17', fillOpacity: 1, interactive: false })
      .bindTooltip(MARKS[k], { permanent: true, direction: 'right' }).addTo(layer);
  }
  const key = `${course().id}:${h.n}`;
  map.invalidateSize();
  if (key !== shownHole) {
    if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 18, animate: false });
    else if (!shownHole || !shownHole.startsWith(`${course().id}:`)) map.setView(fix ? fix.p : [53.8, -1.8], fix ? 17 : 8, { animate: false });
    shownHole = key;
  }
}

/** Reject anything that is not a usable course file before it is stored. */
function checkCourse(c) {
  const pt = (p) => Array.isArray(p) && p.length === 2 && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180 && p.every(Number.isFinite);
  const path = (a, min) => Array.isArray(a) && a.length >= min && a.every(pt);
  if (!c || typeof c.name !== 'string' || !Array.isArray(c.holes) || !c.holes.length || c.holes.length > 36) return null;
  const out = { id: `my-${Date.now()}`, name: c.name.slice(0, 60), source: String(c.source || '').slice(0, 120), holes: [] };
  for (const [i, h] of c.holes.entries()) {
    const o = { n: i + 1 };
    for (const k of ['par', 'si', 'yards']) o[k] = Number.isFinite(h?.[k]) ? h[k] : null;
    for (const k of ['tee', 'front', 'middle', 'back']) if (pt(h?.[k])) o[k] = h[k];
    if (path(h?.line, 2)) o.line = h.line;
    if (path(h?.green, 3)) o.green = h.green;
    if (Array.isArray(h?.bunkers)) o.bunkers = h.bunkers.filter((b) => path(b, 3));
    out.holes.push(o);
  }
  return out;
}
function useCourse(id) { state.courseId = id; state.hole = 0; started = false; visited = false; suggest = null; teeOverride = null; target = null; state.pending = null; save(); render(); }
function addCourse(c) { state.courses[c.id] = c; useCourse(c.id); }

$('#setup').addEventListener('change', async (e) => {
  const t = e.target, d = t.dataset;
  if (d.pick === 'course') return useCourse(t.value);
  if (d.pick === 'hole') return goTo(Number(t.value));
  if (d.info) {
    const v = parseInt(t.value, 10);
    (editsFor()[holes()[state.hole].n] ||= {})[d.info] = v > 0 ? v : null;
    t.value = v > 0 ? v : '';
    $('#setup [data-act=undo]').disabled = false;
    return save();
  }
  if (t.type === 'file' && t.files[0]) {
    let c = null;
    try { c = checkCourse(JSON.parse(await t.files[0].text())); } catch { /* handled below */ }
    if (c) addCourse(c); else alert('That isn’t a course file this app can read.');
  }
});
$('#setup').addEventListener('click', (e) => {
  const d = e.target.dataset;
  if (d.mark) { mark = d.mark; render(); }
  if (d.act === 'here' && fix) {
    if (stale() || fix.accuracy > 15) return alert('GPS isn’t accurate enough yet. Wait a few seconds in the open and try again.');
    setPoint(fix.p);
  }
  if (d.act === 'undo' && confirm('Undo your changes to this hole, including par, stroke index and yards?')) { delete editsFor()[holes()[state.hole].n]; save(); render(); }
  if (d.act === 'new') {
    const name = prompt('Course name'); if (!name?.trim()) return;
    const n = prompt('How many holes?', '18') === '9' ? 9 : 18;
    addCourse(checkCourse({ name: name.trim(), holes: Array.from({ length: n }, () => ({})) }));
  }
  if (d.act === 'export') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...course(), holes: holes() })], { type: 'application/json' }));
    a.download = `${course().name.replace(/[^\w]+/g, '-').toLowerCase()}.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  if (d.act === 'import') $('#setup input[type=file]').click();
});

/* ---------- shell ---------- */
function render() {
  $('#pocket').hidden = !pocket;
  $('main').inert = $('nav').inert = pocket;
  $('meta[name=theme-color]').content = pocket ? '#000000' : '#f5f6f1';
  if (pocket) return renderPocket();
  for (const s of ['play', 'card', 'bag', 'setup']) $(`#${s}`).hidden = s !== tab;
  document.querySelectorAll('nav button').forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  ({ play: renderPlay, card: renderCard, bag: renderBag, setup: renderSetup })[tab]();
}
$('nav').addEventListener('click', (e) => { if (e.target.dataset.tab) { tab = e.target.dataset.tab; render(); scrollTo(0, 0); } });
setInterval(() => {
  // Phones can go quiet when you stand still, so ask again rather than let the yardage look old.
  if (fix && document.visibilityState === 'visible' && Date.now() - fix.time > 10000)
    navigator.geolocation.getCurrentPosition(onFix, () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
  if (tab === 'play' && stale()) render();
}, 5000);

try {
  const c = await (await fetch('courses/crosland-heath.json')).json();
  builtIn[c.id] = c;
  render(); startGps(); keepAwake();
} catch (e) {
  console.error(e);
  $('#play').innerHTML = '<p class="warn">The course did not load. Connect to the internet and reopen the app.</p>';
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
