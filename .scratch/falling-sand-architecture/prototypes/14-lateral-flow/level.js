// Dam break of the left eighth; lake ends at 1/10 of the height. Usage:
// node level.js <W> <H> <hex 0|1> <mode none|glide|micro> <k> [maxTicks]
const S = require('./sim.js');
const [W, H, hex] = process.argv.slice(2, 5).map(Number), mode = process.argv[5], k = +process.argv[6], cap = +(process.argv[7] || 200000);
const w = S.createWorld({ W, H, hex: !!hex, seed: +(process.env.SEED || 1), substeps: +(process.env.SUB || 4), cycle: 'four' });
w.restN = +(process.env.RN || 3); w.table.flow[S.WATER] = 1; w.table.sink[S.SAND] = 64;
if (mode !== 'none') w.lat = { mode, k, wake: +(process.env.WAKE ?? 1), platoon: +(process.env.PLT ?? 0), leap: +(process.env.LEAP ?? 0), aim: +(process.env.AIM ?? 0), look: +(process.env.LOOK ?? 0), reverseOrder: +(process.env.REV ?? 0), steer: +(process.env.STEER ?? 0), hexAny: +(process.env.HEXANY ?? 0) };
S.schedule(w, { type: 'rect', x0: 0, x1: W / 8, y0: Math.round(H * 0.2), y1: H, e: S.WATER });
const at = {}, hist = []; const t0 = Date.now();
let firstFloor = null;
for (let t = 0; t < cap && at[2] == null; t++) {
  S.step(w);
  if (firstFloor == null) { for (let x = W / 8; x < W; x++) if ((w.cells[(H - 1) * W + x] & 255) === S.WATER && x === W - 1) firstFloor = w.tick; }
  if (w.tick % 10 === 0) { const sp = S.levelSpread(w, S.WATER); if (w.tick % (+(process.env.EVERY || 500)) === 0) hist.push(sp); for (const l of [8, 4, 2]) if (sp <= l && at[l] == null) at[l] = w.tick; }
}
// after leveling: let it settle and count writes in a quiet lake
for (let t = 0; t < 1200; t++) S.step(w);
const wr0 = w.writes | 0, lm0 = w.latMoves | 0; for (let t = 0; t < 60; t++) S.step(w);
const r = { W, H, hex, mode, k, sub: w.substeps, at, reachWall: firstFloor, finalSpread: S.levelSpread(w, S.WATER),
  quietWrites60: (w.writes | 0) - wr0 + (w.latMoves | 0) - lm0, conserved: S.conservationOk(w, S.counts(w)),
  balance: +S.balance(w, S.WATER, W / 2).offset.toFixed(2), msPerTick: +((Date.now() - t0) / w.tick).toFixed(2), spreadEvery500: hist };
console.log(JSON.stringify(r));
if (process.env.SUM) console.error('checksum', S.checksum(w));
