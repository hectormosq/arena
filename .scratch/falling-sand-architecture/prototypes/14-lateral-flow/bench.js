// Headless bench for ticket 10 (rest rule). Usage: node bench.js <hex 0|1> <restN 0..3> <scenario basin|hole|pour>
const S = require('./sim.js');
const [hex, restN, scen] = [+process.argv[2], +process.argv[3], process.argv[4]];

function world(W, H) {
  const w = S.createWorld({ W, H, hex: !!hex, seed: +(process.env.SEED || 1), substeps: 4, cycle: 'four' });
  w.restN = restN;
  w.table.flow[S.WATER] = 1;        // Flow Direction on (ADR-0003 amendment)
  w.table.sink[S.SAND] = 64;
  if (process.env.LAT === '1') w.lat = { mode: 'glide', k: +(process.env.K || 32), wake: 1, platoon: 64, leap: 1, aim: 1, look: 4096, steer: 1 };
  return w;
}
const changes = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
const waterIn = (w, y0, y1) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < w.W; x++) if ((w.cells[y * w.W + x] & 255) === S.WATER) n++; return n; };

// Run until spread <= 1, then 600 more Ticks; report changes over the next 60 Ticks and when the World last changed.
function settle(w, maxT, onTick) {
  const at = {}; let prev = w.cells.slice(), lastChange = 0;
  for (let t = 0; t < maxT; t++) {
    if (onTick) onTick(w);
    S.step(w);
    if (changes(prev, w.cells)) lastChange = w.tick;
    prev.set(w.cells);
    if (w.tick % 10 === 0) { const sp = S.levelSpread(w, S.WATER); for (const l of [4, 2, 1]) if (sp <= l && at[l] == null) at[l] = w.tick; }
    if (at[1] != null && w.tick >= at[1] + 660) break;
  }
  let late = 0; // changed Cells per Tick over the last 60 Ticks
  return { at, lastChange, tick: w.tick, spread: S.levelSpread(w, S.WATER) };
}

function measureQuiet(w, n) { const w0 = w.writes | 0; const r = measureQuiet0(w, n); r.subStepWrites = (w.writes | 0) - w0; return r; }
function measureQuiet0(w, n) { let prev = w.cells.slice(), tot = 0, ticksWithChange = 0; for (let t = 0; t < n; t++) { S.step(w); const c = changes(prev, w.cells); tot += c; if (c) ticksWithChange++; prev.set(w.cells); } return { cellsChanged: tot, ticksWithChange }; }

const out = { hex, restN, scen };
if (scen === 'basin') {
  const H = +(process.argv[5] || 256), cap = +(process.argv[6] || 20000);
  const w = world(1024, H);
  S.schedule(w, { type: 'rect', x0: 0, x1: 128, y0: H / 4, y1: H, e: S.WATER });
  const hist = []; const r = settle(w, cap, w => { if (w.tick % 2000 === 0) hist.push(S.levelSpread(w, S.WATER)); });
  out.spreadEvery2000 = hist;
  Object.assign(out, r);
  out.quiet60 = measureQuiet(w, 60);
  out.conserved = S.conservationOk(w, S.counts(w));
  out.checksum = S.checksum(w);
} else if (scen === 'hole') {
  const w = world(256, 128);
  S.schedule(w, { type: 'rect', x0: 0, x1: 256, y0: 96, y1: 98, e: S.WALL });
  S.schedule(w, { type: 'rect', x0: 0, x1: 32, y0: 16, y1: 96, e: S.WATER });
  const r = settle(w, 20000);
  out.settle = r; out.quietBefore = measureQuiet(w, 60);
  const total = waterIn(w, 0, 96);
  S.schedule(w, { type: 'rect', x0: 200, x1: 204, y0: 96, y1: 98, e: S.EMPTY });
  const drained = [];
  for (let t = 1; t <= 3000; t++) { S.step(w); if (t % 500 === 0) drained.push(+(waterIn(w, 98, 128) / total).toFixed(3)); }
  out.drainedFractionEvery500 = drained;
  out.conserved = S.conservationOk(w, S.counts(w));
} else if (scen === 'pour') {
  const w = world(1024, 256);
  const pour = w => { if (w.tick < 300) S.schedule(w, { type: 'disc', cx: 512, cy: 4, r: 17, e: S.WATER, mode: 'empty' }); };
  for (let t = 0; t < 1200; t++) { pour(w); S.step(w); }
  out.balance1200 = S.balance(w, S.WATER, 512);
  // keep running to see if the World becomes static
  let prev = w.cells.slice(), lastChange = 0, lastWrite = 0;
  for (let t = 0; t < 8000; t++) { const w0 = w.writes | 0; S.step(w); if ((w.writes | 0) !== w0) lastWrite = w.tick; if (changes(prev, w.cells)) lastChange = w.tick; prev.set(w.cells); }
  out.lastSubStepWriteBy9200 = lastWrite;
  out.balance9200 = S.balance(w, S.WATER, 512);
  out.lastChangeBy9200 = lastChange;
  out.quiet60 = measureQuiet(w, 60);
  out.spread = S.levelSpread(w, S.WATER);
  out.checksum = S.checksum(w);
}
console.log(JSON.stringify(out));
