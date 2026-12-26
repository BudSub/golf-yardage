import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as g from '../golf.js';
import { DEFAULT_BAG } from '../bag.js';

const course = JSON.parse(readFileSync(new URL('../courses/crosland-heath.json', import.meta.url)));
const at = (middle, size = 24) => ({ front: middle - size / 2, middle, back: middle + size / 2, onGreen: false });
const pick = (middle, o = {}) => g.suggestClub({ green: at(middle), clubs: DEFAULT_BAG, ...o });
/** Independent great-circle check. */
const haversine = (a, b) => {
  const r = Math.PI / 180, s = (x) => Math.sin(x / 2) ** 2;
  const k = s((b[0] - a[0]) * r) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * s((b[1] - a[1]) * r);
  return 2 * 6371000 * Math.asin(Math.sqrt(k)) * 1.0936133;
};

test('distance agrees with the great-circle formula to within a yard', () => {
  for (const h of course.holes) {
    const a = h.line[0], b = h.line.at(-1);
    assert.ok(Math.abs(g.yards(a, b) - haversine(a, b)) < 1);
  }
});

test('all 18 holes give sensible front, middle and back yardages from the tee', () => {
  assert.equal(course.holes.length, 18);
  for (const h of course.holes) {
    const y = g.greenYards(g.teeOf(h), h);
    assert.ok(y.front < y.middle && y.middle < y.back, `hole ${h.n}`);
    assert.ok(y.back - y.front > 8 && y.back - y.front < 60, `hole ${h.n} depth ${y.back - y.front}`);
  }
});

test('front and back are right for a square green', () => {
  const d = 1 / (111195 * 1.09361); // one yard of latitude
  const c = d / Math.cos((53.6 * Math.PI) / 180);
  const box = (y1, y2) => [[53.6 + y1 * d, -10 * c], [53.6 + y1 * d, 10 * c], [53.6 + y2 * d, 10 * c], [53.6 + y2 * d, -10 * c]];
  const h = { green: box(140, 160), bunkers: [box(100, 110).map(([a, b]) => [a, b + 30 * c])] };
  const y = g.greenYards([53.6, 0], h);
  assert.deepEqual([y.front, y.middle, y.back].map(Math.round), [140, 150, 160]);
  assert.equal(g.bunkersAhead([53.6, 0], h)[0].side, 'Right');
  assert.equal(g.greenYards([53.6 + 150 * d, 0], h).onGreen, true);
});

test('every club is suggested at its own distance', () => {
  for (const c of DEFAULT_BAG.filter((c) => !c.driver)) {
    const s = pick(c.yards);
    assert.equal(s.club, c.name);
    assert.equal(s.kind, 'full');
  }
});

test('80 to 115 gap becomes a part swing with the 52', () => {
  const s = pick(97);
  assert.equal(s.club, '52°');
  assert.equal(s.kind, 'part');
  assert.equal(s.percent, 84);
});

test('short of the 60 is a part 60, and very short is a chip', () => {
  assert.deepEqual([pick(55).club, pick(55).kind], ['60°', 'part']);
  assert.equal(pick(15).kind, 'chip');
});

test('driver is only ever suggested from the tee', () => {
  for (let d = 5; d < 600; d += 5) assert.notEqual(pick(d).club, 'Driver');
  const s = pick(400, { tee: true, driverYards: 280 });
  assert.equal(s.club, 'Driver');
  assert.equal(s.left, 120);
  assert.equal(pick(200, { tee: true }).club, '4 iron');
  assert.equal(pick(400).club, '3 wood');
});

test('5 wood to 3 wood gap picks the closer club', () => {
  assert.equal(pick(220).club, '5 wood');
  assert.equal(pick(230).club, '3 wood');
});

test('wind changes the club in the right direction', () => {
  assert.equal(pick(150, { wind: { dir: 'into', strength: 'strong' } }).club, '7 iron');
  assert.equal(pick(150, { wind: { dir: 'help', strength: 'strong' } }).club, '9 iron');
  assert.equal(pick(150, { wind: { dir: 'across', strength: 'strong' } }).club, '8 iron');
});

test('starting on any tee opens that hole', () => {
  course.holes.forEach((h, i) => assert.equal(g.nearestHole(g.teeOf(h), course.holes), i));
});

test('walking the whole course moves on one hole at a time, never mid-hole', () => {
  let cur = 0, visited = false;
  const step = (p) => { const r = g.trackHole(p, course.holes, cur, visited); cur = r.hole; visited = r.visited; };
  course.holes.forEach((h, i) => {
    const pts = [...h.line.slice(0, -1), g.middleOf(h)];
    for (let s = 0; s < pts.length - 1; s++)
      for (let k = 0; k <= 20; k++) {
        step([0, 1].map((a) => pts[s][a] + ((pts[s + 1][a] - pts[s][a]) * k) / 20));
        assert.equal(cur, i, `on hole ${i + 1} but showing ${cur + 1}`);
      }
    const next = g.teeOf(course.holes[(i + 1) % 18]);
    const from = g.middleOf(h);
    for (let k = 0; k <= 20; k++) step([0, 1].map((a) => from[a] + ((next[a] - from[a]) * k) / 20));
    assert.equal(cur, (i + 1) % 18, `did not move on from hole ${i + 1}`);
  });
});

test('tee detection: true on the tee, false in the fairway', () => {
  for (const h of course.holes) {
    const t = g.teeOf(h), m = g.middleOf(h);
    assert.ok(g.onTee(t, h));
    assert.ok(!g.onTee([0, 1].map((a) => t[a] + (m[a] - t[a]) / 2), h));
  }
});

test('Crosland Heath card: par 36 out, 71 total, each stroke index used once', () => {
  const sum = (hs) => hs.reduce((a, h) => a + h.par, 0);
  assert.equal(sum(course.holes.slice(0, 9)), 36);
  assert.equal(sum(course.holes), 71);
  assert.deepEqual(course.holes.map((h) => h.si).sort((a, b) => a - b), Array.from({ length: 18 }, (_, i) => i + 1));
});
