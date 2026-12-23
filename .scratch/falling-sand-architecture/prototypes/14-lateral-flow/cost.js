// Share of Tick time spent in the lateral pass, on a mid-flow dam break. node cost.js <W> <H> <hex> <ticks>
const S = require('./sim.js'); const [W, H, hex, T] = process.argv.slice(2).map(Number);
const w = S.createWorld({ W, H, hex: !!hex, seed: 1, substeps: 4, lat: { mode: 'glide', k: 32, wake: 1, platoon: 64, leap: 1, aim: 1, look: 1 << 16, steer: 1 } });
w.restN = 15; w.table.flow[S.WATER] = 1;
S.schedule(w, { type: 'rect', x0: 0, x1: W / 8, y0: Math.round(H * 0.2), y1: H, e: S.WATER });
for (let t = 0; t < 50; t++) S.step(w);
w.timing = true; for (let t = 0; t < T; t++) S.step(w);
console.log(JSON.stringify({ W, H, hex, ticks: T, msMargolusPerTick: +(w.msMargolus / T).toFixed(2), msLateralPerTick: +(w.msLateral / T).toFixed(2), lateralShare: +(w.msLateral / (w.msLateral + w.msMargolus)).toFixed(2) }));
