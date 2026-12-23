// PROTOTYPE (ticket 16 "Measure the Flow Pass Cost and Chunk Sleeping at 2M Cells"). Throwaway, never merged.
//
// A Rust + rayon port of the ticket 14 final rule (prototypes/14-lateral-flow/sim.js, copied here as sim14.js):
// Margolus 2x2 Sub-step (ADR-0003 cycle, Flow Direction, Rest after 15) followed by the row-local flow pass
// (steer, aim, drop wake over the whole Empty run, glide/leap k = 32, platoon 64, facing split).
// It must give the same checksums as sim14.js with sleeping off (see js_check.js).
//
// Parallelism: the Margolus Sub-step runs one rayon task per 64x64 chunk (blocks never overlap in one
// Sub-step, so every chunk is independent). The flow pass runs one task per band of BAND rows; each band
// reads the row below its last row from a copy taken before the pass, so every row sees the row below
// as it was before the pass (the ADR-0003 rule).
//
// Sleeping (exact by construction, checked by --check-sleep):
// * Margolus: a block is "live" if it changed anything or if a probability gate with 0 < p < 256 had its
//   preconditions met (it could fire under another hash). A chunk that saw no live block in 4 consecutive
//   processed Sub-steps (every offset once) and no write to any Cell it reads since then is skipped.
//   Any write to a Cell (Margolus, flow pass, Command) wakes every chunk whose blocks read that Cell.
// * Flow pass: whether a row's pass changes anything does not depend on the hash (every trigger writes),
//   so a row is skipped when its last pass changed nothing and neither it nor the row below was written
//   since.

use rayon::prelude::*;
use std::cell::UnsafeCell;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicU8, AtomicUsize, Ordering::{AcqRel, Acquire, Relaxed, Release}};
use std::sync::Arc;
use std::time::Instant;

const EMPTY: u8 = 0;
const SAND: u8 = 1;
const WATER: u8 = 2;
const GAS: u8 = 3;
const WALL: u8 = 4;
const A_LIQUID: u8 = 2;
const A_GAS: u8 = 3;
const A_POWDER: u8 = 1;
const A_STATIC: u8 = 4;
const ARCH: [u8; 5] = [0, 1, 2, 3, 4];
const MOVABLE: [u8; 5] = [0, 1, 1, 1, 0];
const FLUID: [u8; 5] = [1, 0, 1, 1, 0];
const DEN: [u8; 5] = [100, 200, 150, 50, 255];
const SL: [u8; 5] = [0, 255, 255, 255, 0];
const DI: [u8; 5] = [0, 0, 255, 192, 0];
const SK: [u8; 5] = [0, 64, 0, 0, 0]; // ADR-0003 tuning: sand sink 64
const FL: [u8; 5] = [0, 0, 1, 0, 0];
const RN: u32 = 15;
const K: i32 = 32;
const PLT: i32 = 64;
const CH: usize = 64; // chunk size
const BAND: usize = 8; // flow-pass rows per rayon task

const ST_DIR: u32 = 1 << 16;
const ST_HAS: u32 = 2 << 16;
const ST_BITS: u32 = 3 << 16;
const ST_REST: u32 = 1 << 16;
const ST_CNT_SHIFT: u32 = 18;
const ST_CNT: u32 = 15 << 18;

#[inline(always)]
fn tp(v: u8) -> u32 {
    if v == 255 { 256 } else { v as u32 }
}
#[inline(always)]
fn wake_st(v: u32) -> u32 {
    (if (v & ST_BITS) == ST_REST { v & !ST_BITS } else { v }) & !ST_CNT
}

#[inline(always)]
fn pcg4d(x: i32, y: i32, z: i32, w: i32) -> [u32; 4] {
    let m = |v: i32| (v as u32).wrapping_mul(1664525).wrapping_add(1013904223);
    let (mut x, mut y, mut z, mut w) = (m(x), m(y), m(z), m(w));
    x = x.wrapping_add(y.wrapping_mul(w));
    y = y.wrapping_add(z.wrapping_mul(x));
    z = z.wrapping_add(x.wrapping_mul(y));
    w = w.wrapping_add(y.wrapping_mul(z));
    x ^= x >> 16;
    y ^= y >> 16;
    z ^= z >> 16;
    w ^= w >> 16;
    x = x.wrapping_add(y.wrapping_mul(w));
    y = y.wrapping_add(z.wrapping_mul(x));
    z = z.wrapping_add(x.wrapping_mul(y));
    w = w.wrapping_add(y.wrapping_mul(z));
    [x, y, z, w]
}
#[inline(always)]
fn byte_of(h: &[u32; 4], k: usize) -> u32 {
    (h[k >> 2] >> ((k & 3) << 3)) & 255
}

// (upper, lower, diag, hash slot), already in the sim14.js `ordered` order.
type Link = (usize, usize, bool, usize);
const SQ0: [Link; 4] = [(0, 2, false, 1), (1, 3, false, 2), (1, 2, true, 4), (0, 3, true, 3)];
const SQ1: [Link; 4] = [(0, 2, false, 1), (1, 3, false, 2), (0, 3, true, 3), (1, 2, true, 4)];
const HE0: [Link; 3] = [(1, 2, false, 3), (0, 2, false, 1), (1, 3, false, 2)];
const HE1: [Link; 3] = [(0, 2, false, 1), (1, 3, false, 2), (1, 2, false, 3)];
const HO0: [Link; 3] = [(0, 2, false, 1), (1, 3, false, 3), (0, 3, false, 2)];
const HO1: [Link; 3] = [(0, 3, false, 2), (0, 2, false, 1), (1, 3, false, 3)];
const CYCLE: [(i32, i32); 4] = [(0, 0), (1, 1), (1, 0), (0, 1)];

#[derive(Clone, Copy)]
struct P(*mut u32);
unsafe impl Send for P {}
unsafe impl Sync for P {}
impl P {
    #[inline(always)]
    fn ptr(&self) -> *mut u32 { self.0 }
}

#[repr(align(64))]
struct Pad(AtomicU8);

// A spinning pool: N-1 persistent workers plus the calling thread. Workers busy-wait for the next region
// instead of sleeping, so a region costs no thread wake-up (rayon parks idle threads; in the WSL2 VM a
// wake-up costs hundreds of microseconds). Items are handed out with one atomic counter.
type Job<'a> = dyn Fn(usize, usize) -> (u64, u64) + Sync + 'a;
struct Spin {
    n: usize,
    gen: AtomicUsize,
    job: AtomicUsize, // *const &Job, valid while a region runs
    total: AtomicUsize,
    next: AtomicUsize,
    done: AtomicUsize,
    acc0: AtomicU64,
    acc1: AtomicU64,
}
impl Spin {
    fn start(n: usize) -> Arc<Spin> {
        let s = Arc::new(Spin {
            n, gen: AtomicUsize::new(0), job: AtomicUsize::new(0), total: AtomicUsize::new(0),
            next: AtomicUsize::new(0), done: AtomicUsize::new(0), acc0: AtomicU64::new(0), acc1: AtomicU64::new(0),
        });
        for tid in 1..n {
            let s2 = s.clone();
            std::thread::spawn(move || {
                let mut seen = 0;
                loop {
                    let mut spins = 0u32;
                    while s2.gen.load(Acquire) == seen {
                        std::hint::spin_loop();
                        spins = spins.wrapping_add(1);
                    }
                    seen = s2.gen.load(Acquire);
                    s2.work(tid);
                    s2.done.fetch_add(1, AcqRel);
                }
            });
        }
        s
    }
    fn work(&self, tid: usize) {
        let job: &Job<'static> = unsafe { *(self.job.load(Acquire) as *const &Job<'static>) };
        let total = self.total.load(Acquire);
        let (mut a, mut b) = (0, 0);
        loop {
            let i = self.next.fetch_add(1, AcqRel);
            if i >= total { break; }
            let r = job(i, tid);
            a += r.0;
            b += r.1;
        }
        self.acc0.fetch_add(a, AcqRel);
        self.acc1.fetch_add(b, AcqRel);
    }
    fn run(&self, total: usize, f: &Job<'_>) -> (u64, u64) {
        let fr: &Job<'_> = f;
        let holder: *const &Job<'_> = &fr;
        self.job.store(holder as usize, Release);
        self.total.store(total, Release);
        self.next.store(0, Release);
        self.done.store(0, Release);
        self.acc0.store(0, Release);
        self.acc1.store(0, Release);
        self.gen.fetch_add(1, AcqRel);
        self.work(0);
        while self.done.load(Acquire) < self.n - 1 { std::hint::spin_loop(); }
        (self.acc0.load(Acquire), self.acc1.load(Acquire))
    }
}

#[derive(Clone)]
enum Exec {
    Rayon,
    Spin(Arc<Spin>),
}
impl Exec {
    fn par_for(&self, total: usize, f: &Job<'_>) -> (u64, u64) {
        match self {
            Exec::Rayon => {
                let nt = rayon::current_num_threads();
                (0..total)
                    .into_par_iter()
                    .map(|i| f(i, rayon::current_thread_index().unwrap_or(nt)))
                    .reduce(|| (0, 0), |a, b| (a.0 + b.0, a.1 + b.1))
            }
            Exec::Spin(s) => s.run(total, f),
        }
    }
    fn threads(&self) -> usize {
        match self { Exec::Rayon => rayon::current_num_threads(), Exec::Spin(s) => s.n }
    }
}

struct ScratchCell(UnsafeCell<Scratch>);
unsafe impl Sync for ScratchCell {}

struct World {
    w: usize,
    h: usize,
    hex: bool,
    seed: u32,
    substeps: u32,
    tick: u32,
    cells: Vec<u32>,
    sleep: bool,
    cw: usize,
    chh: usize,
    quiet: Vec<AtomicU8>,
    exec: Exec,
    scratch: Vec<ScratchCell>,
    wake: Vec<Pad>,
    row_write: Vec<AtomicU32>,
    row_run: Vec<AtomicU32>,
    row_live: Vec<AtomicBool>,
    bound: Vec<u32>,
    epoch: u32,
    cmd_delta: [i64; 5],
    // per-tick stats
    ms_marg: f64,
    ms_flow: f64,
    chunks_run: u64,
    rows_run: u64,
    writes: u64,
}

struct Ctx<'a> {
    w: usize,
    h: usize,
    cw: usize,
    wake: &'a [Pad],
    row_write: &'a [AtomicU32],
    epoch: u32,
}
impl<'a> Ctx<'a> {
    #[inline(always)]
    fn touch(&self, x: usize, y: usize) {
        let rw = &self.row_write[y];
        if rw.load(Relaxed) != self.epoch {
            rw.store(self.epoch, Relaxed);
        }
        let cx = x / CH;
        let cy = y / CH;
        let xl = x % CH == 0 && cx > 0;
        let yl = y % CH == 0 && cy > 0;
        self.flag(cx, cy);
        if xl { self.flag(cx - 1, cy); }
        if yl { self.flag(cx, cy - 1); }
        if xl && yl { self.flag(cx - 1, cy - 1); }
    }
    #[inline(always)]
    fn flag(&self, cx: usize, cy: usize) {
        let f = &self.wake[cy * self.cw + cx].0;
        if f.load(Relaxed) == 0 {
            f.store(1, Relaxed);
        }
    }
}

impl World {
    fn new(w: usize, h: usize, hex: bool, seed: u32, substeps: u32, sleep: bool, exec: Exec) -> World {
        let cw = (w + CH - 1) / CH;
        let chh = (h + CH - 1) / CH;
        let nb = (h + BAND - 1) / BAND;
        World {
            w, h, hex, seed, substeps, tick: 0,
            cells: vec![0; w * h],
            sleep, cw, chh,
            quiet: (0..cw * chh).map(|_| AtomicU8::new(0)).collect(),
            scratch: (0..exec.threads() + 1).map(|_| ScratchCell(UnsafeCell::new(Scratch::new(w)))).collect(),
            exec,
            wake: (0..cw * chh).map(|_| Pad(AtomicU8::new(0))).collect(),
            row_write: (0..h).map(|_| AtomicU32::new(1)).collect(),
            row_run: (0..h).map(|_| AtomicU32::new(0)).collect(),
            row_live: (0..h).map(|_| AtomicBool::new(true)).collect(),
            bound: vec![0; nb * w],
            epoch: 2,
            cmd_delta: [0; 5],
            ms_marg: 0.0, ms_flow: 0.0, chunks_run: 0, rows_run: 0, writes: 0,
        }
    }
    fn ctx(&self) -> Ctx<'_> {
        Ctx { w: self.w, h: self.h, cw: self.cw, wake: &self.wake, row_write: &self.row_write, epoch: self.epoch }
    }
    fn merge_wakes(&mut self) {
        for c in 0..self.quiet.len() {
            if self.wake[c].0.load(Relaxed) != 0 {
                self.wake[c].0.store(0, Relaxed);
                self.quiet[c].store(0, Relaxed);
            }
        }
    }

    // Command: fill a rectangle (sim14.js setCell semantics, shade from the hash).
    fn rect(&mut self, x0: usize, x1: usize, y0: usize, y1: usize, e: u8) {
        self.epoch += 1;
        let (w, tick, seed) = (self.w, self.tick, self.seed);
        let mut touched = vec![];
        for y in y0..y1.min(self.h) {
            for x in x0..x1.min(w) {
                let i = y * w + x;
                let old = (self.cells[i] & 255) as u8;
                if old == e { continue; }
                let hh = pcg4d(x as i32, y as i32, tick as i32, (seed ^ 0x5bd1e995) as i32);
                self.cells[i] = e as u32 | (byte_of(&hh, 0) << 8);
                self.cmd_delta[old as usize] -= 1;
                self.cmd_delta[e as usize] += 1;
                touched.push((x, y));
            }
        }
        let ctx = self.ctx();
        for (x, y) in touched { ctx.touch(x, y); }
        self.merge_wakes();
    }

    fn margolus(&mut self, g: u32) {
        self.epoch += 1;
        let (ox, oy) = CYCLE[(g % 4) as usize];
        let p = P(self.cells.as_mut_ptr());
        let (sleep, cw, hex, seed) = (self.sleep, self.cw, self.hex, self.seed);
        let ctx = Ctx { w: self.w, h: self.h, cw, wake: &self.wake, row_write: &self.row_write, epoch: self.epoch };
        let ctx = &ctx;
        let quiet = &self.quiet;
        let (ran, writes) = self.exec.par_for(quiet.len(), &|c, _tid| {
            let q = quiet[c].load(Relaxed);
            if sleep && q >= 4 { return (0, 0); }
            let (live, wr) = margolus_chunk(ctx, p, c % cw, c / cw, ox, oy, g, hex, seed);
            quiet[c].store(if live { 0 } else { q.saturating_add(1) }, Relaxed);
            (1, wr)
        });
        self.chunks_run += ran;
        self.writes += writes;
        self.merge_wakes();
    }

    fn flow(&mut self, g: u32) {
        self.epoch += 1;
        let (w, h) = (self.w, self.h);
        let nb = (h + BAND - 1) / BAND;
        // copy the first row of every band but the first, before the pass
        for b in 1..nb {
            let y = b * BAND;
            self.bound[(b - 1) * w..b * w].copy_from_slice(&self.cells[y * w..y * w + w]);
        }
        let p = P(self.cells.as_mut_ptr());
        let bound = &self.bound;
        let (sleep, hex, seed, epoch) = (self.sleep, self.hex, self.seed, self.epoch);
        let ctx = self.ctx();
        let ctx = &ctx;
        let rw = &self.row_write;
        let rr = &self.row_run;
        let rl = &self.row_live;
        let scratch = &self.scratch;
        let (rows, writes) = self.exec.par_for(nb, &|b, tid| {
                    let s = unsafe { &mut *scratch[tid].0.get() };
                    let mut rows = 0u64;
                    let mut writes = 0u64;
                    for y in b * BAND..((b + 1) * BAND).min(h) {
                        if sleep && !rl[y].load(Relaxed) {
                            let run = rr[y].load(Relaxed);
                            if rw[y].load(Relaxed) < run && (y + 1 >= h || rw[y + 1].load(Relaxed) < run) {
                                continue;
                            }
                        }
                        rows += 1;
                        rr[y].store(epoch, Relaxed);
                        let row = unsafe { std::slice::from_raw_parts_mut(p.ptr().add(y * w), w) };
                        let below: Option<&[u32]> = if y + 1 >= h {
                            None
                        } else if y + 1 < (b + 1) * BAND {
                            Some(unsafe { std::slice::from_raw_parts(p.ptr().add((y + 1) * w), w) })
                        } else {
                            Some(&bound[b * w..b * w + w])
                        };
                        let n = flow_row(s, row, below, y, w, hex, g, seed);
                        if n > 0 {
                            for x in 0..w {
                                if row[x] != s.orig[x] { ctx.touch(x, y); }
                            }
                        }
                        rl[y].store(n > 0, Relaxed);
                        writes += n as u64;
                    }
                    (rows, writes)
        });
        self.rows_run += rows;
        self.writes += writes;
        self.merge_wakes();
    }

    fn step(&mut self) {
        for s in 0..self.substeps {
            let g = self.tick * self.substeps + s;
            let t0 = Instant::now();
            self.margolus(g);
            let t1 = Instant::now();
            self.flow(g);
            let t2 = Instant::now();
            self.ms_marg += (t1 - t0).as_secs_f64() * 1e3;
            self.ms_flow += (t2 - t1).as_secs_f64() * 1e3;
        }
        self.tick += 1;
    }

    fn checksum(&self) -> u32 {
        let mut h: u32 = 0x811c9dc5;
        for &v in &self.cells { h = (h ^ v).wrapping_mul(16777619); }
        h
    }
    fn conservation_ok(&self) -> bool {
        let mut c = [0i64; 5];
        for &v in &self.cells { c[(v & 255) as usize] += 1; }
        (0..5).all(|e| c[e] == if e == 0 { (self.w * self.h) as i64 } else { 0 } + self.cmd_delta[e])
    }
    fn level_spread(&self) -> usize {
        let (mut mn, mut mx) = (usize::MAX, 0);
        for x in 0..self.w {
            let n = (0..self.h).filter(|&y| (self.cells[y * self.w + x] & 255) as u8 == WATER).count();
            mn = mn.min(n);
            mx = mx.max(n);
        }
        mx - mn
    }
}

#[allow(clippy::too_many_arguments)]
fn margolus_chunk(ctx: &Ctx, p: P, cx: usize, cy: usize, ox: i32, oy: i32, g: u32, hex: bool, seed: u32) -> (bool, u64) {
    let (w, h) = (ctx.w as i32, ctx.h as i32);
    let xs = if cx == 0 && ox == 1 { -1 } else { (cx * CH) as i32 + ox };
    let xe = ((cx * CH + CH - 1) as i32).min(w - 1);
    let ys = if cy == 0 && oy == 1 { -1 } else { (cy * CH) as i32 + oy };
    let ye = ((cy * CH + CH - 1) as i32).min(h - 1);
    let mut live = false;
    let mut writes = 0u64;
    let mut idx = [0isize; 4];
    let mut wd = [0u32; 4];
    let mut e = [0u8; 4];
    let mut mv = [false; 4];
    let mut y0 = ys;
    while y0 <= ye {
        let ord: [&[Link]; 2] = if hex {
            if y0 & 1 == 0 { [&HE0, &HE1] } else { [&HO0, &HO1] }
        } else {
            [&SQ0, &SQ1]
        };
        let mut x0 = xs;
        while x0 <= xe {
            let mut anym = 0u8;
            for k in 0..4 {
                let x = x0 + (k & 1) as i32;
                let y = y0 + (k >> 1) as i32;
                if x >= 0 && y >= 0 && x < w && y < h {
                    let i = (y * w + x) as isize;
                    idx[k] = i;
                    wd[k] = unsafe { *p.ptr().offset(i) };
                    e[k] = (wd[k] & 255) as u8;
                } else {
                    idx[k] = -1;
                    wd[k] = WALL as u32;
                    e[k] = WALL;
                }
                mv[k] = false;
                anym |= MOVABLE[e[k] as usize];
            }
            if anym == 0 || (e[0] == e[1] && e[1] == e[2] && e[2] == e[3]) {
                x0 += 2;
                continue;
            }
            let hh = pcg4d(x0 + 4, y0 + 4, g as i32, seed as i32);
            let links = ord[(hh[0] & 1) as usize];
            let mut changed = false;
            // 1) density swap
            for &(u, l, diag, slot) in links {
                if mv[u] || mv[l] { continue; }
                let (eu, el) = (e[u], e[l]);
                if eu == el { continue; }
                let (au, al) = (ARCH[eu as usize], ARCH[el as usize]);
                if au == A_STATIC || al == A_STATIC || DEN[eu as usize] <= DEN[el as usize] { continue; }
                let mut pp;
                if au == A_POWDER || au == A_LIQUID {
                    pp = if diag { tp(SL[eu as usize]) } else { 256 };
                    if al == A_LIQUID { pp = (pp * tp(SK[eu as usize])) >> 8; }
                } else if al == A_GAS {
                    pp = if diag { tp(SL[el as usize]) } else { 256 };
                } else {
                    continue;
                }
                if pp > 0 && pp < 256 { live = true; }
                if byte_of(&hh, slot) < pp {
                    e[u] = el;
                    e[l] = eu;
                    wd.swap(u, l);
                    mv[u] = true;
                    mv[l] = true;
                    changed = true;
                    wd[u] = wake_st(wd[u]);
                    wd[l] = wake_st(wd[l]);
                }
            }
            // 2) lateral
            for r in 0..2 {
                let i = 2 * r;
                let j = i + 1;
                if mv[i] || mv[j] { continue; }
                let (ei, ej) = (e[i], e[j]);
                for k in i..=j {
                    let ek = e[k];
                    let eo = e[if k == i { j } else { i }];
                    if FL[ek as usize] == 0 { continue; }
                    let back: isize = if ARCH[ek as usize] == A_GAS {
                        if r == 0 { k as isize + 2 } else { -1 }
                    } else if r == 1 {
                        k as isize - 2
                    } else {
                        -1
                    };
                    if back < 0 { continue; }
                    let before = wd[k];
                    if e[back as usize] == ek {
                        let mut s = wd[k] & !ST_CNT;
                        if (s & ST_BITS) == ST_REST { s &= !ST_BITS; }
                        if eo == ek {
                            s &= !ST_BITS;
                        } else if FLUID[eo as usize] == 0 && (s & ST_HAS) != 0 && (((s & ST_DIR) != 0) == (k == i)) {
                            s ^= ST_DIR;
                        }
                        wd[k] = s;
                    } else if !(FLUID[eo as usize] != 0 && eo != ek) {
                        let points_in = ((wd[k] & ST_DIR) != 0) == (k == i);
                        if (wd[k] & ST_HAS) != 0 && points_in {
                            let c = ((wd[k] & ST_CNT) >> ST_CNT_SHIFT) + 1;
                            if c >= RN {
                                wd[k] = (wd[k] & !(ST_BITS | ST_CNT)) | ST_REST;
                            } else {
                                wd[k] = ((wd[k] ^ ST_DIR) & !ST_CNT) | (c << ST_CNT_SHIFT);
                            }
                        }
                    }
                    if wd[k] != before { changed = true; }
                }
                if ei == ej { continue; }
                let (ai, aj) = (ARCH[ei as usize], ARCH[ej as usize]);
                if FLUID[ei as usize] != 0 && FLUID[ej as usize] != 0 {
                    let m = if ai == A_LIQUID { ei } else if aj == A_LIQUID { ej } else if ai == A_GAS { ei } else { ej };
                    if FL[m as usize] != 0 {
                        let k = if m == ei { i } else { j };
                        if (wd[k] & ST_BITS) == ST_REST { continue; }
                        if (wd[k] & ST_HAS) == 0 {
                            wd[k] |= ST_HAS | if byte_of(&hh, 8) & 1 != 0 { ST_DIR } else { 0 };
                            changed = true;
                        }
                        if ((wd[k] & ST_DIR) != 0) != (k == i) { continue; }
                    }
                    let pp = tp(DI[m as usize]);
                    if pp > 0 && pp < 256 { live = true; }
                    if byte_of(&hh, 5 + r) >= pp { continue; }
                } else {
                    continue; // creep is 0 in the MVP table
                }
                e[i] = ej;
                e[j] = ei;
                wd.swap(i, j);
                mv[i] = true;
                mv[j] = true;
                changed = true;
            }
            if changed {
                live = true;
                for k in 0..4 {
                    if idx[k] >= 0 {
                        let cur = unsafe { *p.ptr().offset(idx[k]) };
                        if cur != wd[k] {
                            unsafe { *p.ptr().offset(idx[k]) = wd[k] };
                            writes += 1;
                            let i = idx[k] as usize;
                            ctx.touch(i % ctx.w, i / ctx.w);
                        }
                    }
                }
            }
            x0 += 2;
        }
        y0 += 2;
    }
    (live, writes)
}

struct Scratch {
    orig: Vec<u32>,
    row: Vec<u32>,
    tgt: Vec<i32>,
    head: Vec<i32>,
    mark: Vec<u8>,
    vac: Vec<usize>,
    emp: Vec<usize>,
    drr: Vec<u8>,
    drl: Vec<u8>,
}
impl Scratch {
    fn new(w: usize) -> Scratch {
        Scratch {
            orig: vec![0; w], row: vec![0; w], tgt: vec![0; w], head: vec![0; w], mark: vec![0; w],
            vac: Vec::with_capacity(w), emp: Vec::with_capacity(w), drr: vec![0; w], drl: vec![0; w],
        }
    }
}

#[inline(always)]
fn supported(x: usize, y: usize, e: u8, below: Option<&[u32]>, w: usize, hex: bool) -> bool {
    let Some(b) = below else { return true };
    let de = DEN[e as usize];
    let lighter = |v: u32| {
        let n = (v & 255) as usize;
        FLUID[n] != 0 && DEN[n] < de
    };
    if !hex {
        return !lighter(b[x]);
    }
    let a = if y & 1 == 1 { x as isize } else { x as isize - 1 };
    let la = a >= 0 && lighter(b[a as usize]);
    let lb = ((a + 1) as usize) < w && lighter(b[(a + 1) as usize]);
    !(la || lb)
}
#[inline(always)]
fn is_flow_liquid(v: u32) -> bool {
    let e = (v & 255) as usize;
    FL[e] != 0 && ARCH[e] == A_LIQUID
}
#[inline(always)]
fn mover(v: u32) -> i32 {
    if !is_flow_liquid(v) { return 0; }
    let s = v & ST_BITS;
    if s & ST_HAS == 0 { return 0; }
    if s & ST_DIR != 0 { 1 } else { -1 }
}

// One row of the flow pass; returns the number of Cells written.
#[allow(clippy::too_many_arguments)]
fn flow_row(s: &mut Scratch, row: &mut [u32], below: Option<&[u32]>, y: usize, w: usize, hex: bool, g: u32, seed: u32) -> usize {
    if !row.iter().any(|&v| is_flow_liquid(v)) { return 0; }
    s.orig.copy_from_slice(row);
    s.row.copy_from_slice(row);
    let rw = &mut s.row;
    let mut any = false;
    let empty = |v: u32| (v & 255) as u8 == EMPTY;
    // whole-run reach: does the Empty run on each side hold a step down?
    s.drr.fill(0);
    s.drl.fill(0);
    let mut x = 0;
    while x < w {
        if !empty(rw[x]) { x += 1; continue; }
        let mut b = x;
        let mut drop = false;
        while b < w && empty(rw[b]) {
            if !drop && !supported(b, y, WATER, below, w, hex) { drop = true; }
            b += 1;
        }
        if drop {
            if x > 0 { s.drr[x - 1] = 1; }
            if b < w { s.drl[b] = 1; }
        }
        x = b;
    }
    // steer
    let mut x = 0;
    while x < w {
        if !is_flow_liquid(rw[x]) { x += 1; continue; }
        let mut b = x;
        while b < w && is_flow_liquid(rw[b]) { b += 1; }
        let r = s.drr[b - 1] == 1;
        let l = s.drl[x] == 1;
        if r != l {
            for i in x..b {
                let v = rw[i];
                if !supported(i, y, (v & 255) as u8, below, w, hex) { continue; }
                let nv = (v & !(ST_BITS | ST_CNT)) | ST_HAS | if r { ST_DIR } else { 0 };
                if (v & (ST_BITS | ST_CNT)) != (nv & (ST_BITS | ST_CNT)) {
                    rw[i] = nv;
                    any = true;
                }
            }
        }
        x = b;
    }
    // aim / drop wake, then glide / leap
    for x in 0..w {
        s.tgt[x] = x as i32;
        s.head[x] = x as i32;
        let v = rw[x];
        if is_flow_liquid(v) {
            let e = (v & 255) as u8;
            if (v & ST_BITS) == 0 {
                if supported(x, y, e, below, w, hex) {
                    let r = x + 1 < w && empty(rw[x + 1]);
                    let l = x > 0 && empty(rw[x - 1]);
                    if r || l {
                        let mut right = r;
                        if r && l {
                            right = pcg4d(x as i32, y as i32, g as i32, (seed ^ 0x1b873593) as i32)[2] & 1 == 1;
                        }
                        rw[x] = (v & !(ST_BITS | ST_CNT)) | ST_HAS | if right { ST_DIR } else { 0 };
                    }
                }
            } else if (v & ST_BITS) == ST_REST && supported(x, y, e, below, w, hex) {
                let r = s.drr[x] == 1;
                let l = s.drl[x] == 1;
                if r || l {
                    let mut right = r;
                    if r && l {
                        right = pcg4d(x as i32, y as i32, g as i32, (seed ^ 0x68e31da4) as i32)[1] & 1 == 1;
                    }
                    rw[x] = (v & !(ST_BITS | ST_CNT)) | ST_HAS | if right { ST_DIR } else { 0 };
                }
            }
        }
        let v = rw[x];
        let d = mover(v);
        if d == 0 || !supported(x, y, (v & 255) as u8, below, w, hex) { continue; }
        let mut r = 0;
        let mut ground = false;
        for j in 1..=K {
            let nx = x as i32 + d * j;
            if nx < 0 || nx >= w as i32 || !empty(rw[nx as usize]) { break; }
            r = j;
            if supported(nx as usize, y, (v & 255) as u8, below, w, hex) {
                ground = true;
            } else if ground {
                break;
            }
        }
        if r != 0 {
            s.tgt[x] = x as i32 + d * r;
            any = true;
        }
    }
    if !any {
        let mut n = 0;
        for x in 0..w {
            if row[x] != rw[x] { row[x] = rw[x]; n += 1; }
        }
        return n;
    }
    // facing heads split the gap
    for x in 0..w {
        if s.tgt[x] <= x as i32 { continue; }
        let mut b = x + 1;
        while b < w && empty(rw[b]) { b += 1; }
        if b >= w || s.tgt[b] >= b as i32 || s.tgt[x] < s.tgt[b] { continue; }
        let m = (b - x - 1) as i32;
        let hh = pcg4d(x as i32, y as i32, g as i32, (seed ^ 0x2545f491) as i32);
        let hm = (m >> 1) + if m & 1 == 1 { (hh[0] & 1) as i32 } else { 0 };
        s.tgt[x] = s.tgt[x].min(x as i32 + hm);
        s.tgt[b] = s.tgt[b].max(x as i32 + hm + 1);
    }
    // platoon
    for pass in 0..2 {
        let d: i32 = if pass == 1 { -1 } else { 1 };
        for st in 0..w {
            let x = if d > 0 { w - 1 - st } else { st };
            if s.tgt[x] != x as i32 { continue; }
            let v = rw[x];
            if mover(v) != d || !supported(x, y, (v & 255) as u8, below, w, hex) { continue; }
            let nx = x as i32 + d;
            if nx < 0 || nx >= w as i32 { continue; }
            let nx = nx as usize;
            let t = s.tgt[nx];
            if t == nx as i32 || mover(rw[nx]) != d { continue; }
            let head = s.head[nx];
            if (head - x as i32).abs() > PLT { continue; }
            s.tgt[x] = x as i32 + (t - nx as i32);
            s.head[x] = head;
        }
    }
    // write back as a permutation
    row.copy_from_slice(rw);
    s.mark.fill(0);
    for x in 0..w {
        if s.tgt[x] != x as i32 { s.mark[s.tgt[x] as usize] = 1; }
    }
    s.vac.clear();
    s.emp.clear();
    for x in 0..w {
        if s.tgt[x] != x as i32 {
            row[s.tgt[x] as usize] = rw[x];
            if s.mark[x] == 0 { s.vac.push(x); }
        } else if s.mark[x] == 1 {
            s.emp.push(x);
        }
    }
    assert_eq!(s.vac.len(), s.emp.len(), "flow pass lost a Cell");
    for n in 0..s.vac.len() { row[s.vac[n]] = rw[s.emp[n]]; }
    let mut n = 0;
    for x in 0..w {
        if row[x] != s.orig[x] { n += 1; }
    }
    n
}

// ---- reference scenes (the same Commands as js_check.js) ----
fn scene_cmds(wd: &mut World, scene: &str, warm: u32) {
    let (w, h, t) = (wd.w, wd.h, wd.tick);
    match scene {
        "dam" => {
            if t == 0 { wd.rect(0, w / 8, (h as f64 * 0.2).round() as usize, h, WATER); }
        }
        "lake" => {
            if t == 0 { wd.rect(0, w, h - h / 10, h, WATER); }
        }
        "pour" => {
            wd.rect(w / 3 - 4, w / 3 + 4, 0, 2, WATER);
            wd.rect(2 * w / 3 - 4, 2 * w / 3 + 4, 0, 2, SAND);
        }
        "asleep" => {
            if t == 0 {
                wd.rect(0, w, h - h / 10, h, WATER);
                let c = 3 * w / 4;
                wd.rect(c - w / 30, c + w / 30, h / 2, h / 2 + 4, WALL);
            }
            if t >= warm {
                let c = 3 * w / 4;
                wd.rect(c - 2, c + 2, 0, 1, SAND);
            }
        }
        "gas" => {
            if t == 0 { wd.rect(w / 4, 3 * w / 4, h / 2, h, GAS); }
        }
        _ => panic!("unknown scene {scene}"),
    }
}

fn arg<T: std::str::FromStr>(args: &[String], k: &str, d: T) -> T {
    args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).and_then(|v| v.parse().ok()).unwrap_or(d)
}

fn pct(v: &mut [f64], p: f64) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[((v.len() as f64 - 1.0) * p).round() as usize]
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let threads: usize = arg(&args, "--threads", 0);
    let exec: String = arg(&args, "--exec", "rayon".to_string());
    if exec == "spin" {
        let n = if threads > 0 { threads } else { std::thread::available_parallelism().unwrap().get() };
        run(&args, Exec::Spin(Spin::start(n)));
        std::process::exit(0); // the spinning workers never end
    }
    let mut b = rayon::ThreadPoolBuilder::new();
    if threads > 0 { b = b.num_threads(threads); }
    let pool = b.build().unwrap();
    // the whole run inside the pool: the driving thread is a rayon worker, so a region needs no injection
    pool.install(|| run(&args, Exec::Rayon));
}

fn run(args: &[String], ex: Exec) {
    let args = args.to_vec();
    let scene: String = arg(&args, "--scene", "dam".to_string());
    let w: usize = arg(&args, "--w", 1920);
    let h: usize = arg(&args, "--h", 1080);
    let hex: bool = arg::<u32>(&args, "--hex", 0) == 1;
    let ticks: u32 = arg(&args, "--ticks", 600);
    let warm: u32 = arg(&args, "--warm", 0); // Ticks run before timing starts
    let sleep: bool = arg::<u32>(&args, "--sleep", 1) == 1;
    let every: u32 = arg(&args, "--sum-every", 0);
    let check_sleep = args.iter().any(|a| a == "--check-sleep");
    let nthreads = ex.threads();
    let exname = match ex { Exec::Rayon => "rayon", Exec::Spin(_) => "spin" };

    if args.iter().any(|a| a == "--forkjoin") {
        // cost of one near-empty parallel region over 510 items (one per chunk), as in every Sub-step phase
        let v: Vec<AtomicU32> = (0..510).map(|_| AtomicU32::new(0)).collect();
        for gap_us in [0u64, 2000] {
            let mut t = vec![];
            for _ in 0..400 {
                if gap_us > 0 { std::thread::sleep(std::time::Duration::from_micros(gap_us)); }
                let t0 = Instant::now();
                let r = ex.par_for(v.len(), &|i, _| (pcg4d(i as i32, 1, 2, 3)[0] as u64, 0));
                std::hint::black_box(r);
                t.push(t0.elapsed().as_secs_f64() * 1e6);
            }
            println!("{{\"forkjoin\":true,\"exec\":\"{exname}\",\"threads\":{nthreads},\"idleBeforeUs\":{gap_us},\"usP50\":{:.1},\"usP95\":{:.1}}}", pct(&mut t, 0.5), pct(&mut t, 0.95));
        }
        return;
    }

    if check_sleep {
        // the same scene with sleeping on and off, compared every 10 Ticks
        let mut a = World::new(w, h, hex, 1, 4, true, ex.clone());
        let mut b = World::new(w, h, hex, 1, 4, false, ex.clone());
        let mut first_diff = None;
        for _ in 0..warm + ticks {
            scene_cmds(&mut a, &scene, warm);
            scene_cmds(&mut b, &scene, warm);
            a.step();
            b.step();
            if a.tick % 10 == 0 && a.checksum() != b.checksum() {
                first_diff = Some(a.tick);
                break;
            }
        }
        let skipped = 1.0 - a.chunks_run as f64 / b.chunks_run as f64;
        println!(
            "{{\"check\":\"sleep\",\"scene\":\"{scene}\",\"w\":{w},\"h\":{h},\"hex\":{hex},\"ticks\":{},\"identical\":{},\"firstDiff\":{:?},\"sum\":\"{:08x}\",\"chunkWorkSkipped\":{:.3},\"rowWorkSkipped\":{:.3},\"conservation\":{}}}",
            a.tick, first_diff.is_none(), first_diff, a.checksum(), skipped,
            1.0 - a.rows_run as f64 / b.rows_run as f64, a.conservation_ok() && b.conservation_ok()
        );
        return;
    }

    let mut wd = World::new(w, h, hex, 1, 4, sleep, ex.clone());
    for _ in 0..warm {
        scene_cmds(&mut wd, &scene, warm);
        wd.step();
        if every > 0 && wd.tick % every == 0 { println!("{{\"tick\":{},\"sum\":\"{:08x}\"}}", wd.tick, wd.checksum()); }
    }
    let nchunks = (wd.cw * wd.chh) as f64;
    let mut tick_ms = vec![];
    let (mut marg, mut flow, mut cr, mut rr, mut wr) = (0.0, 0.0, 0u64, 0u64, 0u64);
    let mut samples = vec![];
    for _ in 0..ticks {
        wd.ms_marg = 0.0;
        wd.ms_flow = 0.0;
        wd.chunks_run = 0;
        wd.rows_run = 0;
        wd.writes = 0;
        let t0 = Instant::now();
        scene_cmds(&mut wd, &scene, warm);
        wd.step();
        tick_ms.push(t0.elapsed().as_secs_f64() * 1e3);
        marg += wd.ms_marg;
        flow += wd.ms_flow;
        cr += wd.chunks_run;
        rr += wd.rows_run;
        wr += wd.writes;
        if every > 0 && wd.tick % every == 0 {
            println!("{{\"tick\":{},\"sum\":\"{:08x}\"}}", wd.tick, wd.checksum());
        }
        if wd.tick % 100 == 0 {
            samples.push(format!(
                "[{},{:.2},{:.2},{:.2},{:.3},{:.3}]",
                wd.tick, *tick_ms.last().unwrap(), wd.ms_marg, wd.ms_flow,
                wd.chunks_run as f64 / (nchunks * 4.0), wd.rows_run as f64 / (h as f64 * 4.0)
            ));
        }
    }
    let n = ticks as f64;
    let mean = tick_ms.iter().sum::<f64>() / n;
    let spread = if scene == "dam" || scene == "lake" { wd.level_spread() as i64 } else { -1 };
    let mut t2 = tick_ms.clone();
    println!(
        "{{\"exec\":\"{exname}\",\"scene\":\"{scene}\",\"w\":{w},\"h\":{h},\"hex\":{hex},\"threads\":{nthreads},\"sleep\":{sleep},\"warm\":{warm},\"ticks\":{ticks},\
\"msTickMean\":{mean:.2},\"msTickP50\":{:.2},\"msTickP95\":{:.2},\"msTickMax\":{:.2},\"msMargolusPerTick\":{:.2},\"msFlowPerTick\":{:.2},\
\"flowShare\":{:.2},\"chunksAwake\":{:.3},\"rowsRun\":{:.3},\"writesPerTick\":{:.0},\"sum\":\"{:08x}\",\"spread\":{spread},\"conservation\":{},\
\"samples[tick,ms,marg,flow,chunksAwake,rowsRun]\":[{}]}}",
        pct(&mut t2, 0.5), pct(&mut t2, 0.95), pct(&mut t2, 1.0), marg / n, flow / n, flow / (marg + flow),
        cr as f64 / (nchunks * 4.0 * n), rr as f64 / (h as f64 * 4.0 * n), wr as f64 / n, wd.checksum(), wd.conservation_ok(),
        samples.join(",")
    );
}
