import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as g from '../golf.js';
import * as pl from '../plan.js';
import { DEFAULT_BAG } from '../bag.js';

const d = 1 / (111195 * 1.09361);
const course = JSON.parse(readFileSync(new URL('../courses/crosland-heath.json', import.meta.url)));
const straight = (len, extra = {}) => ({ line: [[53.6, 0], [53.6 + len * d, 0]], middle: [53.6 + len * d, 0], par: 5, ...extra });
const favs = (shots = [], own = [80, 115, 125]) => pl.favourites(own, shots);
const plan = (len, o = {}) => pl.planShot({ p: [53.6, 0], h: straight(len, o.hole), clubs: DEFAULT_BAG, favs: favs(), ...o });
const shots = (yards, result, n) => Array.from({ length: n }, () => ({ yards, result }));

test('leaves a favourite number rather than hitting the longest club', () => {
  const o = plan(356, { tee: true, driverYards: 260 }).options[0];
  assert.equal(o.club, '3 wood');
  assert.equal(o.favourite, 115);
  assert.ok(Math.abs(o.leaves - 116) < 2);
});

test('goes for the green inside the limit and on par 3s', () => {
  assert.equal(plan(200), null);
  assert.equal(plan(225, { tee: true, hole: { par: 3 } }), null);
  assert.ok(plan(225));
});

test('a chosen number is respected', () => {
  for (const t of [80, 115, 125]) assert.equal(plan(300, { target: t }).options[0].favourite, t);
});

test('moves it up when no favourite is in reach', () => {
  const r = plan(462, { tee: true, driverYards: 260 });
  assert.equal(r.reached, false);
  assert.equal(r.options[0].club, 'Driver');
});

test('never plans the driver off the fairway', () => {
  for (let y = 215; y < 600; y += 5) assert.ok(plan(y).options.every((o) => o.club !== 'Driver'));
});

test('wind into you means the same club leaves more', () => {
  const calm = plan(356, { target: 115 }).options[0], into = plan(356, { target: 125, wind: { dir: 'into', strength: 'light' } }).options[0];
  assert.equal(calm.club, '3 wood');
  assert.equal(into.club, '3 wood');
  assert.ok(into.leaves > calm.leaves + 8);
});

test('avoids laying up into a bunker, and warns if there is no other way', () => {
  const box = (y) => { const at = 53.6 + y * d, w = 2 * d; return [[at - w, -w], [at - w, w], [at + w, w], [at + w, -w]]; };
  const clear = plan(300).options[0];
  const safe = plan(300, { hole: { bunkers: [box(clear.goes)] } }).options[0];
  assert.notEqual(safe.club, clear.club);
  assert.equal(safe.bunker, false);
  assert.equal(plan(356, { hole: { bunkers: [box(240)] } }).options[0].bunker, true);
});

test('follows a dogleg instead of cutting the corner', () => {
  const k = d / Math.cos((53.6 * Math.PI) / 180);
  const h = { line: [[53.6, 0], [53.6 + 240 * d, 0], [53.6 + 240 * d, 120 * k]], middle: [53.6 + 240 * d, 120 * k] };
  const at = pl.landing([53.6, 0], h, 200);
  assert.ok(Math.abs(g.yards([53.6, 0], at) - 200) < 2 && Math.abs(at[1]) < k);
});

test('learns a new favourite only from enough good shots', () => {
  const base = shots(150, 'miss', 6);
  assert.deepEqual(pl.learned([...base, ...shots(100, 'close', 4)]), []);
  const l = pl.learned([...base, ...shots(100, 'close', 6)]);
  assert.deepEqual(l.map((x) => x.yards), [100]);
  assert.ok(favs([...base, ...shots(100, 'close', 6)]).some((f) => f.yards === 100 && f.learned));
  assert.ok(!pl.favourites([80], [...base, ...shots(100, 'close', 6)], [100]).some((f) => f.yards === 100));
});

test('results change which favourite is preferred', () => {
  // 240 leaves 80 with one club or 115 with another; results decide between them
  const pick = (s) => plan(290, { favs: favs(s, [80, 115]) }).options[0].favourite;
  assert.equal(pick([...shots(80, 'close', 8), ...shots(115, 'miss', 8)]), 80);
  assert.equal(pick([...shots(80, 'miss', 8), ...shots(115, 'close', 8)]), 115);
});

test('every Crosland Heath par 4 and 5 gets a usable plan from the tee', () => {
  for (const h of course.holes) {
    const r = pl.planShot({ p: g.teeOf(h), h, clubs: DEFAULT_BAG, favs: favs(), tee: true, driverYards: 260 });
    if (pl.isPar3(h)) { assert.equal(r, null); continue; }
    assert.ok(r, `hole ${h.n}`);
    const o = r.options[0];
    console.log(`hole ${h.n}: ${o.club}, leaves ${Math.round(o.leaves)}${r.reached ? ` (favourite ${o.favourite})` : ''}${r.options[1] ? ` | or ${r.options[1].club}, leaves ${Math.round(r.options[1].leaves)}` : ''}`);
  }
});
