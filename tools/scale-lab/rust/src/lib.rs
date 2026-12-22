//! WebAssembly ports of DenseEngine and LineEngine in ../../engines.ts, same rules and layout.
const TRAVEL: i32 = 5;
const INTERVAL: i32 = 10;
const SLOTS: i32 = 400;
const SINK: i32 = 800;
const WHEEL: usize = 256;

/// Matches scatter() in engines.ts.
fn scatter(n: usize, on: bool) -> (Vec<u32>, Vec<u32>, Vec<i32>) {
    let mut fab: Vec<u32> = (0..n as u32).collect();
    let mut delay = vec![0; n];
    let mut state: u32 = 2463534242;
    let mut random = |m: u32| { state ^= state << 13; state ^= state >> 17; state ^= state << 5; state % m };
    if on {
        for i in (0..n).rev() {
            let j = random(i as u32 + 1) as usize;
            fab.swap(i, j);
            delay[i] = random(80) as i32;
        }
    }
    let mut lane_of = vec![0; n];
    for (lane, m) in fab.iter().enumerate() { lane_of[*m as usize] = lane as u32 }
    (fab, lane_of, delay)
}

struct Machines {
    input: Vec<i32>, output: Vec<i32>, remaining: Vec<f64>, net: Vec<u32>,
    demand: Vec<f64>, fraction: Vec<f64>, active: Vec<u32>, count: usize,
    pending: Vec<bool>, listed: Vec<bool>, made: f64, recipe: f64,
}
impl Machines {
    fn new(n: usize, per_net: usize, recipe: f64, primed: i32) -> Self {
        let nets = n.div_ceil(per_net);
        let mut m = Machines {
            input: vec![primed; n], output: vec![0; n], remaining: vec![0.0; n],
            net: (0..n).map(|i| (i / per_net) as u32).collect(),
            demand: vec![0.0; nets], fraction: vec![0.0; nets], active: vec![0; n], count: 0,
            pending: vec![false; n], listed: vec![false; n], made: 0.0, recipe,
        };
        for i in 0..n { m.wake(i) }
        m
    }
    #[inline]
    fn wake(&mut self, i: usize) {
        if self.listed[i] { return }
        self.listed[i] = true;
        self.active[self.count] = i as u32;
        self.count += 1;
    }
    /// Calls `event(machine, true)` when output appears and `event(machine, false)` when input frees.
    #[inline]
    fn step(&mut self, tick: i32, mut event: impl FnMut(usize, bool)) {
        self.demand.fill(0.0);
        let mut kept = 0;
        for a in 0..self.count {
            let i = self.active[a] as usize;
            if self.pending[i] {
                if self.output[i] >= SLOTS { self.listed[i] = false; continue }
                self.pending[i] = false;
                if self.output[i] == 0 { event(i, true) }
                self.output[i] += 1;
                self.remaining[i] = 0.0;
            }
            if self.remaining[i] == 0.0 {
                if self.input[i] < 2 { self.listed[i] = false; continue }
                if self.input[i] >= SLOTS - 1 { event(i, false) }
                self.input[i] -= 2;
                self.remaining[i] = self.recipe;
            }
            self.demand[self.net[i] as usize] += 80.0;
            self.active[kept] = i as u32;
            kept += 1;
        }
        self.count = kept;
        let t = tick as f64;
        let supply = 250.0 + 250.0 * (0.5 + 0.5 * (t / 380.0).sin() * (t / 620.0).sin());
        for (f, d) in self.fraction.iter_mut().zip(&self.demand) {
            *f = if *d > 0.0 { (supply / d).min(1.0) } else { 0.0 };
        }
        for a in 0..kept {
            let i = self.active[a] as usize;
            let left = self.remaining[i] - self.fraction[self.net[i] as usize];
            if left > 1e-7 { self.remaining[i] = left; continue }
            self.made += 1.0;
            if self.output[i] >= SLOTS { self.pending[i] = true; self.remaining[i] = 1e-9; continue }
            self.remaining[i] = 0.0;
            if self.output[i] == 0 { event(i, true) }
            self.output[i] += 1;
        }
    }
}

struct Dense {
    m: Machines, fab: Vec<u32>, lanes: usize, run: usize, tick: i32, endless: bool, source: Vec<f64>, sink: Vec<i32>,
    count: Vec<u8>, first: Vec<i8>, second: Vec<i8>, cooldown: Vec<u8>, arrived: f64,
}
impl Dense {
    #[inline]
    fn put(&mut self, b: usize) {
        if self.count[b] > 0 { self.second[b] = -1 } else { self.first[b] = -1 }
        self.count[b] += 1;
    }
    fn step(&mut self) {
        self.tick += 1;
        let (mut b, mut e) = (0, 0);
        for lane in 0..self.lanes {
            let f = self.fab[lane] as usize;
            for side in 0..2 {
                if self.cooldown[e] > 0 { self.cooldown[e] -= 1 }
                let has = if side == 1 { self.m.output[f] > 0 } else { self.source[lane] > 0.0 };
                if self.cooldown[e] == 0 && self.count[b] < 2 && has {
                    if side == 1 { self.m.output[f] -= 1; self.m.wake(f) } else { self.source[lane] -= 1.0 }
                    self.put(b);
                    self.cooldown[e] = INTERVAL as u8;
                }
                e += 1;
                for k in 0..self.run {
                    let (belt, edge) = (b + k, e + k);
                    if self.cooldown[edge] > 0 { self.cooldown[edge] -= 1 }
                    let n = self.count[belt];
                    if n == 0 { continue }
                    if (self.first[belt] as i32) < TRAVEL { self.first[belt] += 1 }
                    if n == 2 && (self.second[belt] as i32) < TRAVEL { self.second[belt] += 1 }
                    if (self.first[belt] as i32) < TRAVEL || self.cooldown[edge] > 0 { continue }
                    if k < self.run - 1 {
                        if self.count[belt + 1] >= 2 { continue }
                        self.put(belt + 1);
                    } else if side == 1 {
                        if self.sink[lane] >= SINK && !self.endless { continue }
                        self.sink[lane] += 1;
                        self.arrived += 1.0;
                    } else {
                        if self.m.input[f] >= SLOTS { continue }
                        self.m.input[f] += 1;
                        self.m.wake(f);
                    }
                    self.count[belt] -= 1;
                    self.first[belt] = self.second[belt];
                    self.cooldown[edge] = INTERVAL as u8;
                }
                b += self.run;
                e += self.run;
            }
        }
        self.m.step(self.tick, |_, _| {});
    }
}

struct Wheel { bucket: [i32; WHEEL], next: Vec<i32>, wake: Vec<i32>, ready: Vec<i32>, tick: i32 }
impl Wheel {
    #[inline]
    fn schedule(&mut self, event: usize, at: i32) {
        self.wake[event] = at;
        let slot = at as usize % WHEEL;
        self.next[event] = self.bucket[slot];
        self.bucket[slot] = event as i32;
    }
    #[inline]
    fn rouse(&mut self, event: usize) {
        if self.wake[event] == 0 { self.schedule(event, self.ready[event].max(self.tick + 1)) }
    }
}
struct Line {
    m: Machines, fab: Vec<u32>, lane_of: Vec<u32>, w: Wheel, capacity: usize, travel: i32, run: i32, endless: bool, source: Vec<f64>,
    sink: Vec<i32>, head: Vec<u16>, count: Vec<u16>, entered: Vec<i32>, arrived: f64,
}
impl Line {
    fn enter(&mut self, line: usize) {
        let lane = line >> 1;
        let f = self.fab[lane] as usize;
        if self.count[line] as usize >= self.capacity { return }
        if line & 1 == 1 {
            if self.m.output[f] <= 0 { return }
            self.m.output[f] -= 1;
            self.m.wake(f);
        } else {
            if self.source[lane] <= 0.0 { return }
            self.source[lane] -= 1.0;
        }
        let tick = self.w.tick;
        let mut slot = self.head[line] as usize + self.count[line] as usize;
        if slot >= self.capacity { slot -= self.capacity }
        self.entered[line * self.capacity + slot] = tick;
        self.count[line] += 1;
        if self.count[line] == 1 {
            let exit = line * 2 + 1;
            self.w.ready[exit] = self.w.ready[exit].max(tick + self.travel);
            self.w.rouse(exit);
        }
        self.w.ready[line * 2] = tick + INTERVAL;
        self.w.schedule(line * 2, tick + INTERVAL);
    }
    fn leave(&mut self, line: usize) {
        let lane = line >> 1;
        let f = self.fab[lane] as usize;
        if self.count[line] == 0 { return }
        if line & 1 == 1 {
            if self.sink[lane] >= SINK && !self.endless { return }
            self.sink[lane] += 1;
            self.arrived += 1.0;
        } else {
            if self.m.input[f] >= SLOTS { return }
            self.m.input[f] += 1;
            self.m.wake(f);
        }
        let tick = self.w.tick;
        if self.count[line] as usize == self.capacity {
            let entry = line * 2;
            self.w.ready[entry] = self.w.ready[entry].max(tick + self.run);
            self.w.rouse(entry);
        }
        self.count[line] -= 1;
        let h = self.head[line] as usize + 1;
        self.head[line] = if h == self.capacity { 0 } else { h as u16 };
        let (at, exit) = (tick + INTERVAL, line * 2 + 1);
        self.w.ready[exit] = at;
        if self.count[line] > 0 {
            let front = self.entered[line * self.capacity + self.head[line] as usize];
            self.w.schedule(exit, at.max(front + self.travel));
        }
    }
    fn step(&mut self) {
        self.w.tick += 1;
        let tick = self.w.tick;
        let slot = tick as usize % WHEEL;
        let mut event = self.w.bucket[slot];
        self.w.bucket[slot] = -1;
        while event >= 0 {
            let e = event as usize;
            let next = self.w.next[e];
            self.w.wake[e] = 0;
            if e & 1 == 1 { self.leave(e >> 1) } else { self.enter(e >> 1) }
            event = next;
        }
        let (w, lane_of) = (&mut self.w, &self.lane_of);
        self.m.step(tick, |i, output| w.rouse(if output { lane_of[i] as usize * 4 + 2 } else { lane_of[i] as usize * 4 + 1 }));
    }
}

enum Engine { Dense(Dense), Line(Line) }
static mut ENGINE: Option<Engine> = None;
#[allow(static_mut_refs)]
fn engine() -> &'static mut Engine { unsafe { ENGINE.as_mut().unwrap() } }

#[no_mangle]
pub extern "C" fn init(kind: u32, lanes: usize, run: usize, per_net: usize, recipe: f64, source: f64, primed: i32, spread: u32) {
    let (fab, lane_of, delay) = scatter(lanes, spread != 0);
    let m = Machines::new(lanes, per_net, recipe, primed);
    let endless = source.is_infinite();
    let value = if kind == 0 {
        let belts = lanes * run * 2;
        let mut cooldown = vec![INTERVAL as u8; belts + lanes * 2];
        for (lane, d) in delay.iter().enumerate() { cooldown[lane * 2 * (run + 1)] += *d as u8 }
        Engine::Dense(Dense {
            m, fab, lanes, run, tick: 0, endless, source: vec![source; lanes], sink: vec![0; lanes],
            count: vec![0; belts], first: vec![0; belts], second: vec![0; belts],
            cooldown, arrived: 0.0,
        })
    } else {
        let (lines, capacity) = (lanes * 2, run * 2);
        let mut w = Wheel {
            bucket: [-1; WHEEL], next: vec![0; lines * 2], wake: vec![0; lines * 2],
            ready: vec![INTERVAL; lines * 2], tick: 0,
        };
        for i in 0..lines { w.schedule(i * 2, INTERVAL + if i & 1 == 1 { 0 } else { delay[i >> 1] }) }
        Engine::Line(Line {
            m, fab, lane_of, w, capacity, travel: run as i32 * TRAVEL, run: run as i32, endless,
            source: vec![source; lanes], sink: vec![0; lanes], head: vec![0; lines],
            count: vec![0; lines], entered: vec![0; lines * capacity], arrived: 0.0,
        })
    };
    unsafe { ENGINE = Some(value) }
}
#[no_mangle]
pub extern "C" fn step() { match engine() { Engine::Dense(e) => e.step(), Engine::Line(e) => e.step() } }
#[no_mangle]
pub extern "C" fn made() -> f64 { match engine() { Engine::Dense(e) => e.m.made, Engine::Line(e) => e.m.made } }
#[no_mangle]
pub extern "C" fn delivered() -> f64 { match engine() { Engine::Dense(e) => e.arrived, Engine::Line(e) => e.arrived } }
