const S = require('./sim.js');
const [W, H, hex, N] = process.argv.slice(2).map(Number);
const w = S.createWorld({ W, H, hex: !!hex, seed: 1, substeps: 4, cycle: 'four' }); w.restN = N; w.table.flow[S.WATER] = 1;
S.schedule(w, { type: 'rect', x0: 0, x1: W / 8, y0: H / 4, y1: H, e: S.WATER });
const at = {};
for (let t = 0; t < 60000 && at[2] == null; t++) { S.step(w); if (w.tick % 10 === 0) { const sp = S.levelSpread(w, S.WATER); for (const l of [4, 2]) if (sp <= l && at[l] == null) at[l] = w.tick; } }
console.log(JSON.stringify({ W, H, hex, N, depth: (W / 8) * (3 * H / 4) / W, at }));
