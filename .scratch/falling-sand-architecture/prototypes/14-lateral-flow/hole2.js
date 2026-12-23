const S = require('./sim.js'); const hex = +process.argv[2];
const w = S.createWorld({ W: 256, H: 128, hex: !!hex, seed: 1, substeps: 4, lat: process.env.LAT === '1' ? { mode: 'glide', k: 32, wake: 1, platoon: 64, leap: 1, aim: 1, look: +(process.env.LOOK || 64), steer: 1 } : null });
w.restN = +(process.env.RN || 15); w.table.flow[S.WATER] = 1; w.table.sink[S.SAND] = 64;
S.schedule(w, { type: 'rect', x0: 0, x1: 256, y0: 96, y1: 98, e: S.WALL });
S.schedule(w, { type: 'rect', x0: 0, x1: 32, y0: 16, y1: 96, e: S.WATER });
for (let t = 0; t < 1500; t++) S.step(w);
const above = () => { let n = 0; for (let y = 0; y < 96; y++) for (let x = 0; x < 256; x++) if ((w.cells[y * 256 + x] & 255) === 2) n++; return n; };
const tot = above();
S.schedule(w, { type: 'rect', x0: 200, x1: 204, y0: 96, y1: 98, e: S.EMPTY });
for (let t = 0; t < 3000; t++) S.step(w);
console.log('left above shelf', above(), 'of', tot);
for (let y = 90; y < 96; y++) { let s = ''; for (let x = 0; x < 256; x++) { const v = w.cells[y * 256 + x], e = v & 255; s += e === 0 ? '.' : e === 2 ? ((v >>> 16 & 3) === 1 ? 'R' : 'o') : '#'; } console.log(y, s); }
