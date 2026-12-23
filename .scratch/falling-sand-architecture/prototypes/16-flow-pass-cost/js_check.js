// PROTOTYPE (ticket 16): reference checksums from the ticket 14 module (sim14.js, unchanged copy), same scenes
// as src/main.rs. node js_check.js <scene> <W> <H> <hex> <ticks> [warm] -> one checksum every 10 Ticks.
const S = require('./sim14.js');
const [scene, W, H, hex, T, warm = 0] = [process.argv[2], ...process.argv.slice(3).map(Number)];
const w = S.createWorld({ W, H, hex: !!hex, seed: 1, substeps: 4,
  lat: { mode: 'glide', k: 32, wake: 1, platoon: 64, leap: 1, aim: 1, look: 1 << 16, steer: 1 } });
w.restN = 15; w.table.flow[S.WATER] = 1; w.table.sink[S.SAND] = 64;
const R = (x0, x1, y0, y1, e) => S.schedule(w, { type: 'rect', x0, x1, y0, y1, e });
const f = Math.floor;
function cmds(t) {
  if (scene === 'dam' && t === 0) R(0, f(W / 8), Math.round(H * 0.2), H, S.WATER);
  if (scene === 'lake' && t === 0) R(0, W, H - f(H / 10), H, S.WATER);
  if (scene === 'pour') { R(f(W / 3) - 4, f(W / 3) + 4, 0, 2, S.WATER); R(f(2 * W / 3) - 4, f(2 * W / 3) + 4, 0, 2, S.SAND); }
  if (scene === 'asleep') {
    const c = f(3 * W / 4);
    if (t === 0) { R(0, W, H - f(H / 10), H, S.WATER); R(c - f(W / 30), c + f(W / 30), f(H / 2), f(H / 2) + 4, S.WALL); }
    if (t >= warm) R(c - 2, c + 2, 0, 1, S.SAND);
  }
  if (scene === 'gas' && t === 0) R(f(W / 4), f(3 * W / 4), f(H / 2), H, S.GAS);
}
const out = [];
for (let t = 0; t < T; t++) { cmds(w.tick); S.step(w); if (w.tick % 10 === 0) out.push(S.checksum(w)); }
console.log(out.join(' '));
