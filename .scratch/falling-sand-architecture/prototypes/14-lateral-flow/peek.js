const S = require('./sim.js');
const [W, H, hex] = process.argv.slice(2, 5).map(Number), mode = process.argv[5], k = +process.argv[6], T = +process.argv[7];
const w = S.createWorld({ W, H, hex: !!hex, seed: 1, substeps: 4, cycle: 'four' });
w.restN = +(process.env.RN || 3); w.table.flow[S.WATER] = 1; w.table.sink[S.SAND] = 64; if (mode !== 'none') w.lat = { mode, k, wake: +(process.env.WAKE ?? 1), platoon: +(process.env.PLT ?? 0), leap: +(process.env.LEAP ?? 0), aim: +(process.env.AIM ?? 0), look: +(process.env.LOOK ?? 0), steer: +(process.env.STEER ?? 0) };
S.schedule(w, { type: 'rect', x0: 0, x1: W / 8, y0: Math.round(H * 0.2), y1: H, e: S.WATER });
for (let t = 0; t < T; t++) S.step(w);
const col = []; for (let x = 0; x < W; x += 8) { let n = 0; for (let y = 0; y < H; y++) if ((w.cells[y * W + x] & 255) === 2) n++; col.push(n); }
let rest = 0, has = 0, none = 0; for (const v of w.cells) if ((v & 255) === 2) { const s = (v >>> 16) & 3; if (s === 1) rest++; else if (s & 2) has++; else none++; }
console.log(T, 'spread', S.levelSpread(w, 2), 'cols/8', col.join(' '), 'rest', rest, 'dir', has, 'none', none);
