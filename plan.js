// Lay-up planning: choose what to leave yourself first, and the club second.
import { toXY, yards, middleOf, teeOf, playsLike } from './golf.js';

/** How an approach finished, and what it is worth (0 to 1). */
export const RESULTS = { close: 1, green: 0.6, miss: 0 };
const NEAR = 8;        // shots within this many yards count towards a distance
const ENOUGH = 5;      // shots needed before results affect anything
const TOLERANCE = 12;  // a leave this close to a favourite counts as hitting it

const average = (shots) => shots.reduce((a, s) => a + RESULTS[s.result], 0) / shots.length;

/** Your record from around a distance. score is pulled towards your average when shots are few. */
export function record(shots, distance) {
  const near = shots.filter((s) => Math.abs(s.yards - distance) <= NEAR);
  if (!near.length) return { n: 0, onGreen: 0, score: null };
  const all = average(shots);
  return {
    n: near.length,
    onGreen: near.filter((s) => s.result !== 'miss').length / near.length,
    score: (average(near) * near.length + all * 3) / (near.length + 3),
  };
}

/** Distances where you do clearly better than your own average. */
export function learned(shots) {
  if (shots.length < ENOUGH * 2) return [];
  const all = average(shots), found = [];
  for (let d = 30; d <= 200; d += 5) {
    const r = record(shots, d);
    if (r.n < ENOUGH || r.score < all + 0.08) continue;
    const near = shots.filter((s) => Math.abs(s.yards - d) <= NEAR);
    const mid = near.reduce((a, s) => a + s.yards, 0) / near.length;
    found.push({ yards: Math.round(mid / 5) * 5, score: r.score, n: r.n });
  }
  found.sort((a, b) => b.score - a.score || b.n - a.n);
  const out = [];
  for (const f of found) if (out.length < 3 && out.every((o) => Math.abs(o.yards - f.yards) >= 15)) out.push(f);
  return out;
}

/** Your own favourites, plus learned ones that are not already covered or removed. */
export function favourites(own, shots, removed = []) {
  const list = own.map((y) => ({ yards: y, learned: false, ...record(shots, y) }));
  for (const l of learned(shots))
    if (!own.some((y) => Math.abs(y - l.yards) < 10) && !removed.some((y) => Math.abs(y - l.yards) < 10))
      list.push({ yards: l.yards, learned: true, ...record(shots, l.yards) });
  return list.sort((a, b) => a.yards - b.yards);
}

/** Path from where you stand, along the hole, to the middle of the green. */
function route(p, h) {
  const m = middleOf(h);
  const line = [...(h.line ? h.line.slice(0, -1) : [teeOf(h)].filter(Boolean)), m];
  let best = { d: Infinity, i: 0, at: line[0] };
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = toXY(line[i], p), [bx, by] = toXY(line[i + 1], p);
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const k = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    const d = Math.hypot(ax + k * dx, ay + k * dy);
    if (d < best.d) best = { d, i, at: [0, 1].map((a) => line[i][a] + k * (line[i + 1][a] - line[i][a])) };
  }
  return [best.at, ...line.slice(best.i + 1)];
}

/** Where a shot of this length finishes if it follows the hole, or null if it runs past the green. */
export function landing(p, h, distance) {
  const path = route(p, h);
  let hit = null;
  for (let i = 0; i < path.length - 1; i++) {
    const steps = Math.max(1, Math.ceil(yards(path[i], path[i + 1])));
    for (let s = 0; s < steps; s++) {
      const [a, b] = [s / steps, (s + 1) / steps].map((k) => [0, 1].map((x) => path[i][x] + k * (path[i + 1][x] - path[i][x])));
      if (yards(p, a) <= distance && yards(p, b) > distance) hit = a;
    }
  }
  return hit;
}

const nearBunker = (q, h) => (h.bunkers || []).some((b) => b.some((v) => yards(q, v) < 10));

/** Par 3s are always a shot at the green. Uses the hole's length until par is entered. */
export function isPar3(h) {
  if (h.par) return h.par === 3;
  const t = teeOf(h), m = middleOf(h);
  return !!t && !!m && yards(t, m) <= 230;
}

/**
 * Lay-up options, best first, or null when the green is the shot.
 * favs: from favourites(). target: a distance you picked, or null for the app to choose.
 */
export function planShot({ p, h, clubs, favs, tee = false, driverYards, goLimit = 210, wind = { dir: 'none' }, windPct, target = null }) {
  const m = middleOf(h);
  if (!m || !favs.length) return null;
  const left = yards(p, m);
  if (playsLike(left, wind, windPct) <= goLimit || (tee && isPar3(h))) return null;
  const stretch = playsLike(100, wind, windPct) / 100;
  const wanted = target == null ? favs : favs.filter((f) => f.yards === target);
  const scored = favs.filter((f) => f.n >= ENOUGH);
  const norm = scored.length ? scored.reduce((a, f) => a + f.score, 0) / scored.length : 0;

  const shots = clubs
    .filter((c) => c.yards > 0 && (!c.driver || tee))
    .map((c) => {
      const goes = (c.driver ? driverYards || c.yards : c.yards) / stretch;
      const at = landing(p, h, goes);
      if (!at) return null;
      const leaves = yards(at, m);
      const bunker = nearBunker(at, h);
      // Lower is better: miss first, then your results from there, then slightly prefer being closer.
      const cost = (f) => Math.abs(leaves - f.yards) + (f.n >= ENOUGH ? (norm - f.score) * 40 : 0) + f.yards * 0.1;
      const fav = [...wanted].sort((a, b) => cost(a) - cost(b))[0];
      return fav && {
        club: c.name, driver: !!c.driver, goes, at, leaves, bunker, favourite: fav.yards,
        hits: Math.abs(leaves - fav.yards) <= TOLERANCE, cost: cost(fav) + (bunker ? 25 : 0),
      };
    })
    .filter(Boolean);
  if (!shots.length) return null;

  const hits = shots.filter((s) => s.hits).sort((a, b) => a.cost - b.cost);
  if (hits.length) {
    const second = hits.find((s) => s.favourite !== hits[0].favourite);
    return { left, reached: true, options: second ? [hits[0], second] : [hits[0]] };
  }
  // No favourite is reachable with this shot: move it up, staying outside the shortest favourite.
  const floor = Math.min(...wanted.map((f) => f.yards)) - TOLERANCE;
  const up = shots.filter((s) => s.leaves >= floor).sort((a, b) => a.bunker - b.bunker || a.leaves - b.leaves);
  return up.length ? { left, reached: false, options: [up[0]] } : null;
}
