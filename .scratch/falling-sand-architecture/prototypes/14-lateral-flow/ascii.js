const S = require('./sim.js');
const [W, H, hex] = process.argv.slice(2, 5).map(Number), mode = process.argv[5], k = +process.argv[6], T = +process.argv[7], x0 = +process.argv[8], x1 = +process.argv[9], y0 = +process.argv[10];
const w = S.createWorld({ W, H, hex: !!hex, seed: 1, substeps: 4, cycle: 'four' });
w.restN = +(process.env.RN || 3); w.table.flow[S.WATER] = 1; if (mode !== 'none') w.lat = { mode, k, wake: +(process.env.WAKE ?? 1), platoon: +(process.env.PLT ?? 0), leap: +(process.env.LEAP ?? 0), aim: +(process.env.AIM ?? 0), look: +(process.env.LOOK ?? 0), steer: +(process.env.STEER ?? 0) };
S.schedule(w, { type: 'rect', x0: 0, x1: W / 8, y0: Math.round(H * 0.2), y1: H, e: S.WATER });
for (let t = 0; t < T; t++) S.step(w);
// . empty; water: o = no dir, < >, R = rest
for (let y = y0; y < H; y++) { let s = ''; for (let x = x0; x < x1; x++) { const v = w.cells[y * W + x], e = v & 255; if (e === 0) s += '.'; else if (e === 2) { const st = (v >>> 16) & 3; s += st === 0 ? 'o' : st === 1 ? 'R' : st === 3 ? '>' : '<'; } else s += '#'; } console.log(String(y).padStart(3), s); }
