const FallingSand = (() => {
  const EMPTY = 0, SAND = 1, WATER = 2, GAS = 3, WALL = 4, NUM_ELEMENTS = 5;
  const A_NONE = 0, A_POWDER = 1, A_LIQUID = 2, A_GAS = 3, A_STATIC = 4;
  const ARCH = Uint8Array.of(A_NONE, A_POWDER, A_LIQUID, A_GAS, A_STATIC);
  const MOVABLE = Uint8Array.of(0, 1, 1, 1, 0);
  const FLUID = Uint8Array.of(1, 0, 1, 1, 0);   // empty, liquid, gas
  const NAMES = ['empty', 'sand', 'water', 'gas', 'wall'];

  function defaultTable() {
    return {
      density:  Uint8Array.of(100, 200, 150, 50, 255),
      slide:    Uint8Array.of(0, 255, 255, 255, 0),   // down-diagonal (square only; hex has none)
      disperse: Uint8Array.of(0, 0, 255, 192, 0),     // lateral, fluids only
      sink:     Uint8Array.of(0, 96, 0, 0, 0),        // powder sinking into a liquid
      creep:    Uint8Array.of(0, 0, 0, 0, 0),         // EXPERIMENTAL: powder lateral when blocked
      flow:     Uint8Array.of(0, 0, 0, 0, 0),         // EXPERIMENTAL: 1 = keeps a lateral direction in state bits (no undo)
      rest:     Uint8Array.of(0, 0, 0, 0, 0),         // TICKET 10/14: a surface fluid Cell rests after N reversals (0 = off), when w.restN is unset
      // Declared Transitions: the only way besides Commands that an Element's amount changes.
      transitions: [{ from: GAS, to: WATER, touching: WALL, where: 'above', p: 0 }],
    };
  }

  // pcg4d (Jarzynski & Olano 2020), 32-bit integer math.
  const H4 = new Int32Array(4);
  function pcg4d(x, y, z, w) {
    x = (Math.imul(x, 1664525) + 1013904223) | 0; y = (Math.imul(y, 1664525) + 1013904223) | 0;
    z = (Math.imul(z, 1664525) + 1013904223) | 0; w = (Math.imul(w, 1664525) + 1013904223) | 0;
    x = (x + Math.imul(y, w)) | 0; y = (y + Math.imul(z, x)) | 0; z = (z + Math.imul(x, y)) | 0; w = (w + Math.imul(y, z)) | 0;
    x ^= x >>> 16; y ^= y >>> 16; z ^= z >>> 16; w ^= w >>> 16;
    x = (x + Math.imul(y, w)) | 0; y = (y + Math.imul(z, x)) | 0; z = (z + Math.imul(x, y)) | 0; w = (w + Math.imul(y, z)) | 0;
    H4[0] = x; H4[1] = y; H4[2] = z; H4[3] = w;
  }
  const byteOf = k => (H4[k >> 2] >>> ((k & 3) << 3)) & 255;
  const T = t => (t === 255 ? 256 : t);

  // Block cells: 0 = top-left, 1 = top-right, 2 = bottom-left, 3 = bottom-right (storage space).
  // Vertical links: [upper, lower, kind, side]; kind 0 = "down" set, 1 = "down-diagonal" set; side -1 = left, +1 = right.
  const DOWN = 0, DIAG = 1;
  const SQ       = [[0, 2, DOWN, 0], [1, 3, DOWN, 0], [0, 3, DIAG, 1], [1, 2, DIAG, -1]];
  const HEX_EVEN = [[0, 2, DOWN, 1], [1, 3, DOWN, 1], [1, 2, DOWN, -1]];   // top row even: 5 of 6 adjacencies
  const HEX_ODD  = [[0, 2, DOWN, -1], [0, 3, DOWN, 1], [1, 3, DOWN, -1]];  // top row odd: the other 5
  const ordered = (links, rightFirst) => links.map((l, i) => [...l, 1 + i])   // slot = hash byte index
    .sort((a, b) => a[2] - b[2] || (rightFirst ? b[3] - a[3] : a[3] - b[3]));
  const ORD_SQ = [ordered(SQ, 0), ordered(SQ, 1)];
  const ORD_HEX = [[ordered(HEX_EVEN, 0), ordered(HEX_EVEN, 1)], [ordered(HEX_ODD, 0), ordered(HEX_ODD, 1)]];
  // 'four' = ADR-0003 cycle (x offsets 0,1,1,0); 'diag' = classic Margolus (both offsets alternate every Sub-step).
  const CYCLES = { four: [[0, 0], [1, 1], [1, 0], [0, 1]], diag: [[0, 0], [1, 1]],
    // 'eight' = all four offsets, but x repeats only twice per 8 Sub-steps (y always alternates).
    eight: [[0, 0], [1, 1], [0, 0], [1, 1], [1, 0], [0, 1], [1, 0], [0, 1]] };
  const SLOT_LAT = [5, 6], SLOT_CREEP = 7, SLOT_FLOW = 8, SLOT_TRANS = 9;
  const ST_DIR = 1 << 16, ST_HAS = 2 << 16;   // state bit 0 = flows right, bit 1 = has a direction
  // Rest rule (ticket 10): bits 0-1 = 01 means "at rest"; bits 2-3 count reversals of a surface Cell.
  const ST_BITS = 3 << 16, ST_REST = 1 << 16, ST_CNT_SHIFT = 18, ST_CNT = 15 << 18;   // ticket 14: counter widened to state bits 2-5 (free bits), so N can reach 15
  const wake = v => ((v & ST_BITS) === ST_REST ? v & ~ST_BITS : v) & ~ST_CNT;

  function createWorld({ W, H, hex, seed, substeps, cycle = 'four', lat = null }) {
    return { W, H, hex, seed: seed | 0, substeps, cycle, lat, tick: 0, cells: new Uint32Array(W * H),
      table: defaultTable(), pending: [], log: [],
      cmdDelta: new Int32Array(NUM_ELEMENTS), transDelta: new Int32Array(NUM_ELEMENTS), transitionsApplied: 0 };
  }

  // A Command is applied at the start of the next Tick, in the order scheduled.
  function schedule(w, cmd) { w.pending.push(cmd); }

  function setCell(w, x, y, e) {
    const i = y * w.W + x, old = w.cells[i] & 255;
    if (old === e) return;
    pcg4d(x, y, w.tick, w.seed ^ 0x5bd1e995);
    w.cells[i] = e | (byteOf(0) << 8);
    w.cmdDelta[old]--; w.cmdDelta[e]++;
  }

  function applyCommand(w, c) {
    if (c.type === 'param') {
      if (c.key === 'condense') w.table.transitions[0].p = c.v; else w.table[c.key][c.elem] = c.v;
    } else if (c.type === 'rect') {
      for (let y = Math.max(0, c.y0); y < Math.min(w.H, c.y1); y++)
        for (let x = Math.max(0, c.x0); x < Math.min(w.W, c.x1); x++) setCell(w, x, y, c.e);
    } else if (c.type === 'disc') {
      // Integer disc in doubled-x space, so hex odd rows (+1/2 Cell) stay symmetric.
      const h = w.hex ? 1 : 0, ccx = 2 * c.cx + h * (c.cy & 1), r = c.r;
      for (let y = Math.max(0, c.cy - r); y <= Math.min(w.H - 1, c.cy + r); y++)
        for (let x = Math.max(0, c.cx - r - 1); x <= Math.min(w.W - 1, c.cx + r + 1); x++) {
          const dx = 2 * x + h * (y & 1) - ccx, dy = 2 * (y - c.cy);
          if (dx * dx + dy * dy > 4 * r * r + 1) continue;
          const cur = w.cells[y * w.W + x] & 255;
          if (c.mode === 'empty' && cur !== EMPTY) continue;
          if (c.mode === 'replace' && cur === WALL && c.e !== WALL && c.e !== EMPTY) continue;
          setCell(w, x, y, c.e);
        }
    }
  }

  const IDX = new Int32Array(4), WD = new Uint32Array(4), E = new Uint8Array(4), MV = new Uint8Array(4);

  function substep(w, g) {
    const { W, H, cells } = w, TB = w.table;
    const DEN = TB.density, SL = TB.slide, DI = TB.disperse, SK = TB.sink, CR = TB.creep, FL = TB.flow;
    const tr = TB.transitions[0], trP = T(tr.p), RN = (w.restN != null ? w.restN : TB.rest[WATER]) | 0;
    const C = CYCLES[w.cycle], o = C[g % C.length], ox = o[0], oy = o[1];
    for (let y0 = -oy; y0 < H; y0 += 2) {
      const ordSet = w.hex ? ORD_HEX[y0 & 1] : ORD_SQ;
      for (let x0 = -ox; x0 < W; x0 += 2) {
        for (let k = 0; k < 4; k++) {
          const x = x0 + (k & 1), y = y0 + (k >> 1);
          if (x >= 0 && y >= 0 && x < W && y < H) { const i = y * W + x; IDX[k] = i; WD[k] = cells[i]; E[k] = WD[k] & 255; }
          else { IDX[k] = -1; WD[k] = WALL; E[k] = WALL; }   // World edges behave as Wall
          MV[k] = 0;
        }
        if (!(MOVABLE[E[0]] | MOVABLE[E[1]] | MOVABLE[E[2]] | MOVABLE[E[3]])) continue;
        if (E[0] === E[1] && E[1] === E[2] && E[2] === E[3]) continue;
        pcg4d(x0 + 4, y0 + 4, g, w.seed);
        const links = ordSet[H4[0] & 1];   // hash picks left-first or right-first
        let changed = false;

        // 1) Density swap along vertical links: "down" set first, then "down-diagonal" set.
        for (let n = 0; n < links.length; n++) {
          const L = links[n], u = L[0], l = L[1];
          if (MV[u] | MV[l]) continue;
          const eu = E[u], el = E[l];
          if (eu === el) continue;
          const au = ARCH[eu], al = ARCH[el];
          if (au === A_STATIC || al === A_STATIC || DEN[eu] <= DEN[el]) continue;
          let p;
          if (au === A_POWDER || au === A_LIQUID) {          // upper falls
            p = L[2] === DIAG ? T(SL[eu]) : 256;
            if (al === A_LIQUID) p = (p * T(SK[eu])) >> 8;
          } else if (al === A_GAS) {                         // lower rises
            p = L[2] === DIAG ? T(SL[el]) : 256;
          } else continue;
          if (byteOf(L[4]) < p) {
            E[u] = el; E[l] = eu; const t = WD[u]; WD[u] = WD[l]; WD[l] = t; MV[u] = MV[l] = 1; changed = true;
            if (RN) { WD[u] = wake(WD[u]); WD[l] = wake(WD[l]); }   // any vertical move wakes and zeroes the counter
          }
        }
        // 2) Lateral: liquids and gases into any other fluid (disperse).
        for (let r = 0; r < 2; r++) {
          const i = 2 * r, j = i + 1;
          if (MV[i] | MV[j]) continue;
          const ei = E[i], ej = E[j];
          // Flow direction (experimental): a fluid whose direction points at something it cannot enter turns around.
          for (let k = i; k <= j; k++) {
            const ek = E[k], eo = E[k === i ? j : i];
            if (RN) {
              if (!FL[ek]) continue;
              // "Back" = the side against the Archetype's travel (above for liquids, below for gases); visible only from one block row.
              const back = ARCH[ek] === A_GAS ? (r === 0 ? k + 2 : -1) : (r === 1 ? k - 2 : -1);
              if (back < 0) continue;                                  // cannot tell surface from interior here: do nothing
              const before = WD[k];
              if (E[back] === ek) {                                    // interior: never rests, counter stays 0
                let s = WD[k] & ~ST_CNT;
                if ((s & ST_BITS) === ST_REST) s &= ~ST_BITS;           // water poured on top wakes a resting Cell
                if (eo === ek) s &= ~ST_BITS;                           // blocked by own kind: forget the direction
                else if (!FLUID[eo] && (s & ST_HAS) && (((s & ST_DIR) !== 0) === (k === i))) s ^= ST_DIR;  // solid: reverse
                WD[k] = s;
              } else if (!(FLUID[eo] && eo !== ek)) {                  // surface Cell, blocked by a solid or its own kind
                const pointsIn = ((WD[k] & ST_DIR) !== 0) === (k === i);
                if ((WD[k] & ST_HAS) && pointsIn) {
                  const c = ((WD[k] & ST_CNT) >>> ST_CNT_SHIFT) + 1;
                  if (c >= RN) WD[k] = (WD[k] & ~(ST_BITS | ST_CNT)) | ST_REST;
                  else WD[k] = ((WD[k] ^ ST_DIR) & ~ST_CNT) | (c << ST_CNT_SHIFT);
                }
              }
              if (WD[k] !== before) changed = true;
              continue;
            }
            if (!FL[ek] || (FLUID[eo] && eo !== ek)) continue;   // blocked by a solid or by its own kind
            const pointsIn = ((WD[k] & ST_DIR) !== 0) === (k === i);
            if ((WD[k] & ST_HAS) && pointsIn) { WD[k] ^= ST_DIR; changed = true; }
          }
          if (ei === ej) continue;
          const ai = ARCH[ei], aj = ARCH[ej];
          let p = 0;
          if (FLUID[ei] && FLUID[ej]) {
            const m = ai === A_LIQUID ? ei : aj === A_LIQUID ? ej : ai === A_GAS ? ei : ej;
            if (FL[m]) {
              const k = m === ei ? i : j;
              if (RN && (WD[k] & ST_BITS) === ST_REST) continue;        // a resting Cell makes no lateral move
              if (!(WD[k] & ST_HAS)) { WD[k] |= ST_HAS | ((byteOf(SLOT_FLOW) & 1) ? ST_DIR : 0); changed = true; }
              if (((WD[k] & ST_DIR) !== 0) !== (k === i)) continue;   // its direction points out of this block
            }
            p = T(DI[m]);
            if (!(byteOf(SLOT_LAT[r]) < p)) continue;
          } else if (r === 0 && ((ai === A_POWDER && FLUID[ej]) || (aj === A_POWDER && FLUID[ei]))) {
            // EXPERIMENTAL creep: a top-row powder whose in-block falls were all blocked.
            p = T(CR[ai === A_POWDER ? ei : ej]);
            if (!p || !(byteOf(SLOT_CREEP) < p)) continue;
          } else continue;
          E[i] = ej; E[j] = ei; const t = WD[i]; WD[i] = WD[j]; WD[j] = t; MV[i] = MV[j] = 1; changed = true;
        }
        // 3) Declared Transition: gas directly under a Wall condenses into water.
        if (tr.p) {
          for (let n = 0; n < links.length; n++) {
            const u = links[n][0], l = links[n][1];
            if (E[u] === tr.touching && E[l] === tr.from && !MV[l]) {
              if (byteOf(SLOT_TRANS) < trP) {
                E[l] = tr.to; WD[l] = (WD[l] & ~255) | tr.to; MV[l] = 1; changed = true;
                w.transDelta[tr.from]--; w.transDelta[tr.to]++; w.transitionsApplied++;
              }
              break;
            }
          }
        }
        if (changed) for (let k = 0; k < 4; k++) if (IDX[k] >= 0) { if (cells[IDX[k]] !== WD[k]) w.writes = (w.writes | 0) + 1; cells[IDX[k]] = WD[k]; }
      }
    }
  }


  // ---- Ticket 14 candidates: a row-local lateral pass after each Margolus Sub-step ----
  // w.lat = { mode: 'glide', k } : a supported fluid Cell slides up to k Cells along its Flow Direction
  //                                through Empty, stopping on the first unsupported Cell (from which it falls).
  // w.lat = { mode: 'micro', k } : k lateral-only pair passes (alternating x offset), each moving one Cell.
  // Rows run top to bottom in place, so every row reads its support from the row below as it was before the pass:
  // the same result as a fully parallel pass (one GPU thread group per row).
  let SEG = false, DRR = new Uint8Array(0), DRL = new Uint8Array(0), ROW = new Uint32Array(0), TGT = new Int32Array(0), HEAD = new Int32Array(0), MARK = new Uint8Array(0), VAC = new Int32Array(0), EMP = new Int32Array(0);
  function supported(w, x, y, e, below) {          // below = row y+1 words, or null at the floor
    if (!below) return true;
    const DEN = w.table.density, de = DEN[e];
    if (!w.hex) { const n = below[x] & 255; return !(FLUID[n] && DEN[n] < de); }
    const a = (y & 1) ? x : x - 1, b = a + 1;      // odd-r: the two Cells below
    const la = a >= 0 && (FLUID[below[a] & 255] && DEN[below[a] & 255] < de), lb = b < w.W && (FLUID[below[b] & 255] && DEN[below[b] & 255] < de);
    return w.lat && w.lat.hexAny ? !(la && lb) : !(la || lb);   // hexAny: one Cell below is enough
  }
  function mover(w, v) {                            // direction (+1 / -1) of a Cell that may glide, else 0
    const e = v & 255;
    if (!w.table.flow[e] || ARCH[e] !== A_LIQUID) return 0;
    const s = v & ST_BITS;
    if (!(s & ST_HAS)) return 0;                    // no direction yet (00) or at Rest (01)
    return (s & ST_DIR) ? 1 : -1;
  }

  // Drop wake: a supported resting Cell that sees, within k Cells of Empty along its row, an Empty Cell with nothing
  // under it (a step down), takes that way and clears its counter. A level lake shows no such Cell, so it stays still.
  function dropWake(w, row, x, y, below, k, g) {
    const v = row[x], e = v & 255;
    if (!w.table.flow[e] || ARCH[e] !== A_LIQUID) return;
    if ((v & ST_BITS) === 0 && w.lat.aim) {          // aim: no direction yet, open side in the row -> face it
      if (!supported(w, x, y, e, below)) return;
      const r = x + 1 < w.W && (row[x + 1] & 255) === EMPTY, l = x > 0 && (row[x - 1] & 255) === EMPTY;
      if (!r && !l) return;
      let right = r; if (r && l) { pcg4d(x, y, g, w.seed ^ 0x1b873593); right = (H4[2] & 1) === 1; }
      row[x] = (v & ~(ST_BITS | ST_CNT)) | ST_HAS | (right ? ST_DIR : 0); w.aims = (w.aims | 0) + 1; return;
    }
    if ((v & ST_BITS) !== ST_REST || !w.lat.wake) return;
    if (!supported(w, x, y, e, below)) return;
    if (SEG) {                                       // whole-run reach: flags precomputed for this row
      const R = DRR[x] === 1, Lf = DRL[x] === 1; if (!R && !Lf) return;
      let right = R; if (R && Lf) { pcg4d(x, y, g, w.seed ^ 0x68e31da4); right = (H4[1] & 1) === 1; }
      row[x] = (v & ~(ST_BITS | ST_CNT)) | ST_HAS | (right ? ST_DIR : 0); w.wakes = (w.wakes | 0) + 1; return;
    }
    const seen = d => { const D = w.lat.look || k; for (let j = 1; j <= D; j++) { const nx = x + d * j;
      if (nx < 0 || nx >= w.W || (row[nx] & 255) !== EMPTY) return false;
      if (!supported(w, nx, y, e, below)) return true; } return false; };
    const R = seen(1), Lf = seen(-1); if (!R && !Lf) return;
    let right = R; if (R && Lf) { pcg4d(x, y, g, w.seed ^ 0x68e31da4); right = (H4[1] & 1) === 1; }
    row[x] = (v & ~(ST_BITS | ST_CNT)) | ST_HAS | (right ? ST_DIR : 0); w.wakes = (w.wakes | 0) + 1;
  }
  function lateralPass(w, g) {
    const L = w.lat; if (!L || !L.k) return;
    const { W, H, cells } = w, k = L.k;
    if (ROW.length !== W) { ROW = new Uint32Array(W); TGT = new Int32Array(W); HEAD = new Int32Array(W); MARK = new Uint8Array(W); VAC = new Int32Array(W); EMP = new Int32Array(W); DRR = new Uint8Array(W); DRL = new Uint8Array(W); }
    const rev = L.reverseOrder, snap = rev ? cells.slice() : cells;   // reverseOrder: check that row order does not matter
    for (let yy = 0; yy < H; yy++) {
      const y = rev ? H - 1 - yy : yy;
      const row = cells.subarray(y * W, y * W + W);
      const below = y + 1 < H ? snap.subarray((y + 1) * W, (y + 2) * W) : null;
      if (L.mode === 'micro') {
        if (L.wake) { ROW.set(row); for (let x = 0; x < W; x++) if ((ROW[x] & ST_BITS) === ST_REST) { const c = ROW.slice(0); dropWake(w, c, x, y, below, k, g); if (c[x] !== ROW[x]) row[x] = c[x]; } }
        for (let p = 0; p < k; p++) for (let x = (p & 1); x + 1 < W; x += 2) {
          const a = row[x], b = row[x + 1];
          if ((b & 255) === EMPTY && mover(w, a) === 1 && supported(w, x, y, a & 255, below)) { row[x] = b; row[x + 1] = a; w.latMoves = (w.latMoves | 0) + 1; }
          else if ((a & 255) === EMPTY && mover(w, b) === -1 && supported(w, x + 1, y, b & 255, below)) { row[x] = b; row[x + 1] = a; w.latMoves = (w.latMoves | 0) + 1; }
        }
        continue;
      }
      // glide: targets from the row as it was before the pass
      let has = false; for (let x = 0; x < W; x++) { const n = row[x] & 255; if (w.table.flow[n] && ARCH[n] === A_LIQUID) { has = true; break; } }
      if (!has) continue;                            // nothing in this row can take part
      ROW.set(row); let any = false, changedWake = false;
      SEG = L.wake && (L.look || 0) >= W;
      if (SEG) {                                     // for each Cell: does the Empty run on its right / left hold a step down?
        DRR.fill(0); DRL.fill(0);
        for (let x = 0; x < W;) {
          if ((ROW[x] & 255) !== EMPTY) { x++; continue; }
          let b = x, drop = false;
          while (b < W && (ROW[b] & 255) === EMPTY) { if (!drop && !supported(w, b, y, WATER, below)) drop = true; b++; }
          if (drop) { if (x > 0) DRR[x - 1] = 1; if (b < W) DRL[b] = 1; }   // prototype: support judged for water, its only liquid
          x = b;
        }
        // steer: a run of supported flowing liquid whose Empty neighbour holds a step down on exactly one side
        // turns, as a whole, toward that side (a terrace's top row pours over its edge together)
        if (L.steer) for (let x = 0; x < W;) {
          const n = ROW[x] & 255;
          if (!(w.table.flow[n] && ARCH[n] === A_LIQUID)) { x++; continue; }
          let b = x; while (b < W && w.table.flow[ROW[b] & 255] && ARCH[ROW[b] & 255] === A_LIQUID) b++;
          const r = DRR[b - 1] === 1, l = DRL[x] === 1;
          if (r !== l) for (let i = x; i < b; i++) {
            const v = ROW[i];
            if (!supported(w, i, y, v & 255, below)) continue;
            const nv = (v & ~(ST_BITS | ST_CNT)) | ST_HAS | (r ? ST_DIR : 0);
            if ((v & (ST_BITS | ST_CNT)) !== (nv & (ST_BITS | ST_CNT))) { ROW[i] = nv; any = true; }
          }
          x = b;
        }
      }
      for (let x = 0; x < W; x++) {
        TGT[x] = x; HEAD[x] = x; dropWake(w, ROW, x, y, below, k, g); const v = ROW[x], d = mover(w, v);
        if (!d || !supported(w, x, y, v & 255, below)) continue;
        let r = 0, ground = false;
        for (let j = 1; j <= k; j++) {
          const nx = x + d * j;
          if (nx < 0 || nx >= W || (ROW[nx] & 255) !== EMPTY) break;
          r = j;
          // Glide: step onto the first edge, then fall. Leap: a run that starts over open air (leaving a face)
          // may keep crossing air, but once it has passed over support it stops at the next edge.
          if (supported(w, nx, y, v & 255, below)) ground = true; else if (!L.leap || ground) break;
        }
        if (r) { TGT[x] = x + d * r; any = true; }
      }
      if (!any) { for (let x = 0; x < W; x++) if (row[x] !== ROW[x]) row[x] = ROW[x]; continue; }
      // facing pair across one gap: split the gap, the hash gives an odd middle Cell to one side
      for (let x = 0; x < W; x++) {
        if (TGT[x] <= x) continue;                  // right-mover A at x
        let b = x + 1; while (b < W && (ROW[b] & 255) === EMPTY) b++;
        if (b >= W || TGT[b] >= b || TGT[x] < TGT[b]) continue;   // no facing left-mover, or no overlap
        const m = b - x - 1; pcg4d(x, y, g, w.seed ^ 0x2545f491);
        const h = (m >> 1) + ((m & 1) ? (H4[0] & 1) : 0);
        TGT[x] = Math.min(TGT[x], x + h); TGT[b] = Math.max(TGT[b], x + h + 1);
      }
      // platoon: a run of supported Cells flowing the same way moves with its head (at most P behind it)
      if (L.platoon) {
        const P = L.platoon;
        for (let pass = 0; pass < 2; pass++) {
          const d = pass ? -1 : 1;
          for (let s = 0; s < W; s++) {
            const x = d > 0 ? W - 1 - s : s;            // walk from the head side
            if (TGT[x] !== x) continue;
            const v = ROW[x]; if (mover(w, v) !== d || !supported(w, x, y, v & 255, below)) continue;
            const nx = x + d; if (nx < 0 || nx >= W) continue;
            const t = TGT[nx], nv = ROW[nx];
            if (t === nx || mover(w, nv) !== d) continue;   // the Cell ahead must be a moving member of this platoon
            const head = HEAD[nx];
            if (Math.abs(head - x) > P) continue;
            TGT[x] = x + (t - nx); HEAD[x] = head; any = true;
          }
        }
      }
      // write back as a permutation: movers to their targets, displaced Empty Cells to the vacated origins, in order
      row.set(ROW); const hit = MARK; hit.fill(0);
      for (let x = 0; x < W; x++) if (TGT[x] !== x) hit[TGT[x]] = 1;
      let vac = 0, emp = 0;
      for (let x = 0; x < W; x++) {
        if (TGT[x] !== x) { row[TGT[x]] = ROW[x]; w.latMoves = (w.latMoves | 0) + 1; if (!hit[x]) VAC[vac++] = x; }
        else if (hit[x]) EMP[emp++] = x;           // an Empty Cell taken by a mover
      }
      for (let n = 0; n < vac; n++) row[VAC[n]] = ROW[EMP[n]];
      if (vac !== emp) throw new Error('lateral pass lost a Cell');
    }
  }

  function step(w) {
    const cmds = w.pending; w.pending = [];
    for (const c of cmds) { applyCommand(w, c); w.log.push({ tick: w.tick, cmd: c }); }
    for (let s = 0; s < w.substeps; s++) {
      const g = w.tick * w.substeps + s;
      if (w.timing) { const t0 = performance.now(); substep(w, g); const t1 = performance.now(); lateralPass(w, g);
        w.msMargolus = (w.msMargolus || 0) + t1 - t0; w.msLateral = (w.msLateral || 0) + performance.now() - t1; }
      else { substep(w, g); lateralPass(w, g); }
    }
    w.tick++;
  }

  // ---- Read-only measurements ----
  function counts(w) { const c = new Int32Array(NUM_ELEMENTS); for (const v of w.cells) c[v & 255]++; return c; }
  function conservationOk(w, c) {
    for (let e = 0; e < NUM_ELEMENTS; e++)
      if (c[e] !== (e === EMPTY ? w.W * w.H : 0) + w.cmdDelta[e] + w.transDelta[e]) return false;
    return true;
  }
  function checksum(w) { let h = 0x811c9dc5 | 0; for (const v of w.cells) { h = Math.imul(h ^ v, 16777619); } return (h >>> 0).toString(16).padStart(8, '0'); }
  // Left/right balance around a reference x, in doubled-x space (hex odd rows sit +1/2 Cell right).
  function balance(w, e, cx) {
    let L = 0, R = 0, sum = 0, n = 0; const h = w.hex ? 1 : 0;
    for (let y = 0; y < w.H; y++) for (let x = 0; x < w.W; x++) if ((w.cells[y * w.W + x] & 255) === e) {
      const d = 2 * x + h * (y & 1) - 2 * cx; if (d < 0) L++; else if (d > 0) R++; sum += d; n++;
    }
    return { L, R, offset: n ? sum / n / 2 : 0 };
  }
  // Pile shape from per-column contiguous height above the floor.
  function pile(w, e, cx) {
    let maxH = 0, lo = -1, hi = -1;
    for (let x = 0; x < w.W; x++) {
      let h = 0; for (let y = w.H - 1; y >= 0 && (w.cells[y * w.W + x] & 255) === e; y--) h++;
      if (h > 0) { if (lo < 0) lo = x; hi = x; if (h > maxH) maxH = h; }
    }
    if (maxH < 3) return null;
    const deg = r => Math.atan(r) * 180 / Math.PI;
    const hl = cx - lo + 0.5, hr = hi - cx + 0.5;
    return { height: maxH, left: deg(maxH / hl), right: deg(maxH / hr),
             trueHexLeft: deg(maxH * 0.866 / hl), trueHexRight: deg(maxH * 0.866 / hr) };
  }
  // Water surface spread: max - min water Cells per column across the whole box.
  function levelSpread(w, e) {
    let mn = Infinity, mx = 0;
    for (let x = 0; x < w.W; x++) { let n = 0; for (let y = 0; y < w.H; y++) if ((w.cells[y * w.W + x] & 255) === e) n++; if (n < mn) mn = n; if (n > mx) mx = n; }
    return mx - mn;
  }
  function gasStats(w) {
    let n = 0, hsum = 0, ceil = 0;
    for (let y = 0; y < w.H; y++) for (let x = 0; x < w.W; x++) if ((w.cells[y * w.W + x] & 255) === GAS) {
      n++; hsum += (w.H - 1 - y);
      if (y === 0 || (w.cells[(y - 1) * w.W + x] & 255) === WALL) ceil++;
    }
    return n ? { meanHeight: hsum / n / (w.H - 1), underCeiling: ceil, n } : null;
  }

  return { EMPTY, SAND, WATER, GAS, WALL, NAMES, createWorld, schedule, step, counts, conservationOk, checksum,
           balance, pile, levelSpread, gasStats };
})();
module.exports = FallingSand;
