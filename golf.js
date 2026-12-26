// Pure golf logic: no screen, storage or GPS code in here, so it can be tested.
// Points are [lat, lon]. Distances are yards.

const YARDS_PER_DEG = 111195 * 1.09361;

/** Flat x (east) / y (north) in yards, relative to origin. Accurate at golf-course scale. */
export function toXY(p, origin) {
  return [
    (p[1] - origin[1]) * Math.cos((origin[0] * Math.PI) / 180) * YARDS_PER_DEG,
    (p[0] - origin[0]) * YARDS_PER_DEG,
  ];
}

export function yards(a, b) {
  const [x, y] = toXY(b, a);
  return Math.hypot(x, y);
}

/** Area centre of a polygon. */
export function centre(poly) {
  const o = poly[0];
  const q = poly.map((p) => toXY(p, o));
  let area = 0, cx = 0, cy = 0;
  q.forEach(([x1, y1], i) => {
    const [x2, y2] = q[(i + 1) % q.length];
    const c = x1 * y2 - x2 * y1;
    area += c; cx += (x1 + x2) * c; cy += (y1 + y2) * c;
  });
  if (Math.abs(area) < 1e-6) return o;
  cx /= 3 * area; cy /= 3 * area;
  return [
    o[0] + cy / YARDS_PER_DEG,
    o[1] + cx / (YARDS_PER_DEG * Math.cos((o[0] * Math.PI) / 180)),
  ];
}

export function inside(p, poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if (yi > p[0] !== yj > p[0] && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export const teeOf = (h) => h.tee || (h.line && h.line[0]) || null;
export const middleOf = (h) => h.middle || (h.green ? centre(h.green) : null);

/** Shortest distance from p to the hole's line. */
export function offLine(p, h) {
  const m = middleOf(h), t = teeOf(h);
  const line = h.line || [t, m].filter(Boolean);
  if (!line.length) return Infinity;
  if (line.length === 1) return yards(p, line[0]);
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = toXY(line[i], p), [bx, by] = toXY(line[i + 1], p);
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const k = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + k * dx, ay + k * dy));
  }
  return best;
}

/** Straight-line yards to front, middle and back of the green, from where you stand. */
export function greenYards(p, h) {
  const m = middleOf(h);
  if (!m) return null;
  const out = { front: null, middle: yards(p, m), back: null, onGreen: false };
  if (h.green) {
    out.onGreen = inside(p, h.green);
    const [mx, my] = toXY(m, p);
    const len = Math.hypot(mx, my) || 1;
    const ux = mx / len, uy = my / len;
    const hits = [];
    h.green.forEach((a, i) => {
      const [ax, ay] = toXY(a, p), [bx, by] = toXY(h.green[(i + 1) % h.green.length], p);
      const sa = ax * uy - ay * ux, sb = bx * uy - by * ux; // side of the aiming line
      if (sa > 0 !== sb > 0) {
        const k = sa / (sa - sb);
        hits.push((ax + k * (bx - ax)) * ux + (ay + k * (by - ay)) * uy);
      }
    });
    if (hits.length) {
      out.front = Math.max(0, Math.min(...hits));
      out.back = Math.max(0, ...hits);
    }
  }
  if (h.front) out.front = yards(p, h.front);
  if (h.back) out.back = yards(p, h.back);
  return out;
}

/** Bunkers still ahead of you: yards to reach, yards to carry, and side of the line to the green. */
export function bunkersAhead(p, h) {
  const m = middleOf(h);
  if (!m) return [];
  const [mx, my] = toXY(m, p), len = Math.hypot(mx, my) || 1;
  return (h.bunkers || [])
    .map((b) => {
      const q = b.map((v) => toXY(v, p));
      const c = toXY(centre(b), p);
      const ds = q.map(([x, y]) => Math.hypot(x, y));
      return {
        reach: Math.min(...ds),
        carry: Math.max(...ds),
        side: c[0] * my - c[1] * mx > 0 ? 'Right' : 'Left',
        ahead: (c[0] * mx + c[1] * my) / len,
      };
    })
    .filter((b) => b.ahead > 10 && b.ahead < len + 40)
    .sort((a, b) => a.reach - b.reach);
}

/** On (or a little behind) the tee. Generous, because back tees may not be mapped. */
export function onTee(p, h) {
  const t = teeOf(h), m = middleOf(h);
  if (!t || !m) return false;
  const d = yards(p, t);
  return d <= 40 || (d <= 100 && yards(p, m) > yards(t, m) + 0.7 * d);
}

/** Hole to open on when you start: tees beat fairways. */
export function nearestHole(p, holes) {
  let best = null, score = Infinity;
  holes.forEach((h, i) => {
    const t = teeOf(h);
    const s = Math.min(offLine(p, h) + 60, t ? yards(p, t) : Infinity);
    if (s < score) { score = s; best = i; }
  });
  return best;
}

/**
 * Hole tracking. Moves on by itself only to the next hole, once you have been at the
 * current green and are closer to the next tee. Anything else is only a suggestion,
 * because neighbouring fairways can run side by side.
 */
export function trackHole(p, holes, current, visitedGreen) {
  const h = holes[current], m = middleOf(h);
  const toGreen = m ? yards(p, m) : Infinity;
  const visited = visitedGreen || toGreen < 25;
  const next = (current + 1) % holes.length;
  const nt = teeOf(holes[next]);
  if (visited && nt && !(h.green && inside(p, h.green)) && yards(p, nt) < 40 && yards(p, nt) < toGreen)
    return { hole: next, visited: false, suggest: null };
  let suggest = null;
  if (offLine(p, h) > 60) {
    holes.forEach((o, i) => {
      const t = teeOf(o);
      if (i !== current && t && yards(p, t) < 30 && (suggest === null || yards(p, t) < yards(p, teeOf(holes[suggest]))))
        suggest = i;
    });
  }
  return { hole: current, visited, suggest };
}

export const DEFAULT_WIND = { intoLight: 5, intoStrong: 12, helpLight: 3, helpStrong: 8 };

/** How far the shot plays once wind is allowed for. */
export function playsLike(distance, wind, pct = DEFAULT_WIND) {
  const strong = wind.strength === 'strong';
  if (wind.dir === 'into') return distance * (1 + (strong ? pct.intoStrong : pct.intoLight) / 100);
  if (wind.dir === 'help') return distance * (1 - (strong ? pct.helpStrong : pct.helpLight) / 100);
  return distance;
}

/**
 * Choose a club.
 * clubs: [{ name, yards, wedge?, driver? }]. The driver is a total, not a carry, so it is
 * only offered from the tee when no other club gets there.
 */
export function suggestClub({ green, clubs, wind = { dir: 'none' }, windPct, tee = false, driverYards }) {
  const usable = clubs.filter((c) => c.yards > 0);
  const full = usable.filter((c) => !c.driver).sort((a, b) => a.yards - b.yards);
  if (!green || green.onGreen || !full.length) return null;
  const plays = playsLike(green.middle, wind, windPct);
  const scale = green.middle > 0 ? plays / green.middle : 1;
  const front = green.front == null ? plays - 12 : green.front * scale;
  const back = green.back == null ? plays + 12 : green.back * scale;
  const longest = full[full.length - 1];
  const driver = usable.find((c) => c.driver);

  if (plays > longest.yards + 10) {
    const useDriver = tee && driver;
    const club = useDriver ? driver : longest;
    const goes = useDriver ? driverYards || driver.yards : longest.yards;
    const left = Math.round(plays - goes);
    return { club: club.name, kind: 'far', driver: !!useDriver, plays, offset: goes - plays, left };
  }
  if (plays < 30) return { club: full[0].name, kind: 'chip', plays, offset: 0 };

  const lands = (c) => c.yards >= front && c.yards <= back;
  const byMiss = [...full].sort(
    (a, b) => lands(b) - lands(a) || Math.abs(a.yards - plays) - Math.abs(b.yards - plays) || b.yards - a.yards
  );
  const best = byMiss[0];
  const offset = best.yards - plays;
  if (Math.abs(offset) > 10 || !lands(best)) {
    const up = full.find((c) => c.yards > plays);
    if (up && up.wedge && up.yards - plays > 5)
      return { club: up.name, kind: 'part', percent: Math.round((plays / up.yards) * 100), plays, offset: 0 };
  }
  return { club: best.name, kind: 'full', plays, offset, onGreen: lands(best) };
}
