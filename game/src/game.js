// Vesper Reach — Survey the Unknown.
// A space exploration game: pilot a survey ship across a star sector, scan
// planets to log discoveries, dock at stations for fuel and ore, dodge
// asteroids, and gather enough survey data to open the Vesper Gate.
// Plain static files, no network, no libraries. Canvas 1280x720.
import { Synth } from './audio.js';

// ---------------------------------------------------------------- utilities
const W = 1280, H = 720;
const WORLD = 4200;
const DATA_GOAL = 100;
const TAU = Math.PI * 2;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const angDiff = (a, b) => {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};

// ------------------------------------------------------------------- state
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const synth = new Synth();
const errors = [];
window.addEventListener('error', (e) => errors.push(String(e.message || e.error || 'error')));
window.addEventListener('unhandledrejection', (e) => errors.push('rejection: ' + String(e.reason)));

const G = {
  screen: 'title', // title | playing | paused | over | win
  time: 0,
  elapsed: 0,
  score: 0,
  shake: 0,
  log: [],
  nav: null, // {x, y} world-space marker set by mouse click
  scanTarget: null,
  scanProgress: 0,
  scanMax: 2.2,
  mineTarget: null,
  mineProgress: 0,
  docked: null,
  dockTimer: 0,
  lowFuelWarned: false,
  gateAnnounced: false,
  shotMode: null,
  shotScan: false,
  muted: false,
};

const ship = {
  x: 700, y: 2100, vx: 0, vy: 0, angle: -Math.PI / 2,
  fuel: 100, hull: 100, ore: 0, data: 0,
  thrusting: false, invuln: 0, dead: false,
};

// ------------------------------------------------------------ world build
const rng = mulberry32(20261204);

function makeStars(n, depth) {
  const arr = [];
  for (let i = 0; i < n; i++) {
    arr.push({ x: rng() * W, y: rng() * H, r: 0.4 + rng() * 1.6, tw: rng() * TAU, depth });
  }
  return arr;
}
const starsFar = makeStars(150, 0.12);
const starsMid = makeStars(90, 0.3);
const starsNear = makeStars(50, 0.55);
const nebulae = [];
for (let i = 0; i < 9; i++) {
  nebulae.push({
    x: rng() * WORLD, y: rng() * WORLD, r: 500 + rng() * 700,
    hue: [222, 265, 190, 290][i % 4], a: 0.05 + rng() * 0.05,
  });
}

const PLANET_TYPES = {
  ocean:   { c1: '#2e7fd6', c2: '#0a2e55', land: '#3fae6a', cloud: true },
  desert:  { c1: '#d9a55a', c2: '#6e4413', land: '#8a5a24', cloud: false },
  ice:     { c1: '#cfe8f5', c2: '#5f8fb0', land: '#9fc6dd', cloud: false },
  volcanic:{ c1: '#4a2c22', c2: '#120806', land: '#ff6a1f', cloud: false },
  gas:     { c1: '#d8b078', c2: '#7a5a30', land: '#e8c890', cloud: false },
  jungle:  { c1: '#2f9e4f', c2: '#0c3d1e', land: '#1d6e35', cloud: true },
  barren:  { c1: '#9a938a', c2: '#4a453f', land: '#6e6860', cloud: false },
};

const planets = [
  { name: 'Kessia Prime', type: 'ocean',    x: 1500, y: 900,  r: 95,  data: 16, scanned: false },
  { name: 'Thrain',       type: 'desert',   x: 2900, y: 1400, r: 80,  data: 14, scanned: false },
  { name: 'Vell',         type: 'ice',      x: 900,  y: 3300, r: 85,  data: 14, scanned: false },
  { name: 'Marrow',       type: 'volcanic', x: 3300, y: 2900, r: 75,  data: 16, scanned: false },
  { name: 'Ilyra',        type: 'gas',      x: 2100, y: 2100, r: 130, data: 18, scanned: false },
  { name: 'Ostara',       type: 'jungle',   x: 3600, y: 1500, r: 88,  data: 12, scanned: false },
  { name: 'Nadir',        type: 'barren',   x: 1800, y: 3600, r: 70,  data: 10, scanned: false },
];
planets.forEach((p) => {
  p.seed = rng() * 1000;
  p.craters = [];
  for (let i = 0; i < 7; i++) {
    p.craters.push({ a: rng() * TAU, d: rng() * 0.62, r: 0.06 + rng() * 0.12 });
  }
});

const anomalies = [
  { name: 'Derelict Signal',   x: 1200, y: 1800, data: 8, scanned: false, kind: 'signal' },
  { name: 'Ancient Monolith',  x: 3100, y: 700,  data: 8, scanned: false, kind: 'monolith' },
  { name: 'Ion Storm Remnant', x: 2400, y: 3700, data: 8, scanned: false, kind: 'storm' },
];

const stations = [
  { name: 'Kestrel Dock',       x: 600,  y: 2100, r: 46, spin: 0 },
  { name: 'Farlight Anchorage', x: 3400, y: 3400, r: 46, spin: 0 },
];

const gate = { x: 3850, y: 450, r: 72, active: false, spin: 0 };

const asteroids = [];
for (let i = 0; i < 42; i++) {
  let x, y, tries = 0;
  do {
    x = 250 + rng() * (WORLD - 500);
    y = 250 + rng() * (WORLD - 500);
    tries++;
  } while (tries < 20 && (dist(x, y, ship.x, ship.y) < 320 ||
    stations.some((s) => dist(x, y, s.x, s.y) < 260) ||
    planets.some((p) => dist(x, y, p.x, p.y) < p.r + 160)));
  const verts = [];
  const nv = 8 + Math.floor(rng() * 4);
  for (let v = 0; v < nv; v++) verts.push(0.7 + rng() * 0.55);
  asteroids.push({
    x, y, r: 11 + rng() * 16, vx: (rng() - 0.5) * 14, vy: (rng() - 0.5) * 14,
    rot: rng() * TAU, vr: (rng() - 0.5) * 0.5, verts, ore: 3 + Math.floor(rng() * 4),
    shade: 90 + Math.floor(rng() * 60),
  });
}

let particles = [];
function burst(x, y, color, n, speed, life) {
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU;
    const s = (0.3 + rng() * 0.7) * speed;
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: life * (0.5 + rng() * 0.5), max: life, color, size: 1 + rng() * 2.4 });
  }
}

// -------------------------------------------------------------------- input
const keys = new Set();
const KEYMAP = {
  w: 'thrust', arrowup: 'thrust',
  s: 'brake', arrowdown: 'brake',
  a: 'left', arrowleft: 'left',
  d: 'right', arrowright: 'right',
  e: 'scan',
};
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return;
  synth.unlock();
  if (k === 'enter') { if (G.screen === 'title' || G.screen === 'over' || G.screen === 'win') startGame(); return; }
  if (k === 'r') { if (G.screen !== 'title') startGame(); return; }
  if (k === 'p' || k === 'escape') {
    if (G.screen === 'playing') { G.screen = 'paused'; synth.setThrust(false); }
    else if (G.screen === 'paused') G.screen = 'playing';
    return;
  }
  if (k === 'h') { G.help = !G.help; return; }
  if (k === 'm') { G.muted = synth.toggleMute(); return; }
  if (KEYMAP[k]) keys.add(KEYMAP[k]);
});
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (KEYMAP[k]) keys.delete(KEYMAP[k]);
});
canvas.addEventListener('click', (e) => {
  synth.unlock();
  if (G.screen === 'title' || G.screen === 'over' || G.screen === 'win') { startGame(); return; }
  if (G.screen !== 'playing') return;
  const rect = canvas.getBoundingClientRect();
  const sx = (e.clientX - rect.left) / rect.width * W;
  const sy = (e.clientY - rect.top) / rect.height * H;
  const cam = camera();
  G.nav = { x: cam.x + sx, y: cam.y + sy };
  log('Nav marker set.');
  synth.click();
});

// ------------------------------------------------------------------- camera
function camera() {
  const cx = clamp(ship.x - W / 2, 0, WORLD - W);
  const cy = clamp(ship.y - H / 2, 0, WORLD - H);
  return { x: cx, y: cy };
}

// --------------------------------------------------------------------- log
function log(msg) {
  const t = Math.floor(G.elapsed);
  const mm = String(Math.floor(t / 60)).padStart(2, '0');
  const ss = String(t % 60).padStart(2, '0');
  G.log.unshift(`[${mm}:${ss}] ${msg}`);
  if (G.log.length > 6) G.log.length = 6;
}

// ------------------------------------------------------------------ flow
function resetWorld() {
  ship.x = 700; ship.y = 2100; ship.vx = 0; ship.vy = 0;
  ship.angle = -Math.PI / 2; ship.fuel = 100; ship.hull = 100;
  ship.ore = 0; ship.data = 0; ship.thrusting = false; ship.invuln = 0; ship.dead = false;
  planets.forEach((p) => { p.scanned = false; });
  anomalies.forEach((a) => { a.scanned = false; });
  asteroids.forEach((a) => { a.ore = 3 + Math.floor(rng() * 4); });
  gate.active = false;
  particles = [];
  G.score = 0; G.elapsed = 0; G.log = []; G.nav = null;
  G.scanTarget = null; G.scanProgress = 0; G.mineTarget = null; G.mineProgress = 0;
  G.docked = null; G.dockTimer = 0; G.lowFuelWarned = false; G.gateAnnounced = false;
  G.shotScan = false; G.help = false;
}

function startGame() {
  resetWorld();
  G.screen = 'playing';
  log('Survey launch: Kestrel Dock. Scan 7 planets, gather 100 data, open the Vesper Gate.');
  synth.click();
}

function gameOver() {
  G.screen = 'over';
  ship.dead = true;
  burst(ship.x, ship.y, '#ffb347', 90, 260, 1.4);
  burst(ship.x, ship.y, '#ff5a3c', 60, 180, 1.1);
  synth.stopThrust();
  synth.lose();
  log('Hull destroyed. Survey lost.');
}

function winGame() {
  if (G.screen !== 'playing') return;
  G.screen = 'win';
  const bonus = Math.max(0, Math.round(900 - G.elapsed)) * 1;
  G.score += bonus;
  burst(gate.x, gate.y, '#ffd76a', 120, 320, 1.6);
  burst(gate.x, gate.y, '#7fe3ff', 80, 240, 1.3);
  synth.stopThrust();
  synth.win();
  log(`Vesper Gate crossed! Time bonus +${bonus}.`);
}

// ------------------------------------------------------------- shot setup
// ?shot=start | play | scan | gate — deterministic staged states used by the
// screenshots. These are ordinary game states, not a separate renderer.
function applyShot() {
  const q = new URLSearchParams(location.search).get('shot');
  if (!q) return;
  G.shotMode = q;
  if (q === 'start') { G.screen = 'title'; return; }
  resetWorld();
  G.screen = 'playing';
  if (q === 'play') {
    ship.x = 2050; ship.y = 2000; ship.vx = 60; ship.vy = -40; ship.angle = -0.6;
    ship.data = 34; ship.ore = 3; G.score = 340;
    planets[0].scanned = true; planets[4].scanned = true;
    log('Scan complete: Kessia Prime — ocean world, 16 data.');
    log('Scan complete: Ilyra — gas giant, 18 data.');
    log('Ore mined: 3 units. Sell at a station.');
  } else if (q === 'scan') {
    ship.x = planets[0].x + 60; ship.y = planets[0].y - 100;
    ship.vx = 0; ship.vy = 0; ship.angle = 1.2;
    ship.data = 16; G.score = 160;
    planets[0].scanned = false;
    G.scanTarget = planets[0]; G.scanProgress = 1.15; G.shotScan = true;
    log('Scanning Kessia Prime… hold position.');
  } else if (q === 'gate') {
    ship.data = 100; ship.ore = 2; G.score = 1000 + 50;
    planets.forEach((p) => { p.scanned = true; });
    gate.active = true;
    ship.x = gate.x - 260; ship.y = gate.y + 120; ship.vx = 55; ship.vy = -20; ship.angle = -0.35;
    log('Survey complete: 100 data. The Vesper Gate is open!');
    log('Fly into the gate to finish the survey.');
  }
}

// ------------------------------------------------------------------ update
function update(dt) {
  G.time += dt;
  if (G.screen !== 'playing') return;
  G.elapsed += dt;

  // --- ship flight
  const rot = 3.4 * dt;
  if (keys.has('left')) ship.angle -= rot;
  if (keys.has('right')) ship.angle += rot;
  ship.thrusting = false;
  if (keys.has('thrust') && ship.fuel > 0 && !G.docked) {
    const a = 250;
    ship.vx += Math.cos(ship.angle) * a * dt;
    ship.vy += Math.sin(ship.angle) * a * dt;
    ship.fuel = Math.max(0, ship.fuel - 5.5 * dt);
    ship.thrusting = true;
    if (ship.thrusting && Math.random() < 0.6) {
      particles.push({
        x: ship.x - Math.cos(ship.angle) * 14, y: ship.y - Math.sin(ship.angle) * 14,
        vx: -Math.cos(ship.angle) * 90 + (Math.random() - 0.5) * 30,
        vy: -Math.sin(ship.angle) * 90 + (Math.random() - 0.5) * 30,
        life: 0.35, max: 0.35, color: Math.random() < 0.5 ? '#ffb347' : '#ff7a2e', size: 1.5 + Math.random() * 1.5,
      });
    }
  }
  synth.setThrust(ship.thrusting);
  if (keys.has('brake')) {
    ship.vx *= Math.max(0, 1 - 2.6 * dt);
    ship.vy *= Math.max(0, 1 - 2.6 * dt);
  }
  // mild drag
  ship.vx *= Math.max(0, 1 - 0.12 * dt);
  ship.vy *= Math.max(0, 1 - 0.12 * dt);
  const spd = Math.hypot(ship.vx, ship.vy);
  const MAXV = 430;
  if (spd > MAXV) { ship.vx *= MAXV / spd; ship.vy *= MAXV / spd; }
  ship.x = clamp(ship.x + ship.vx * dt, 30, WORLD - 30);
  ship.y = clamp(ship.y + ship.vy * dt, 30, WORLD - 30);
  if (ship.invuln > 0) ship.invuln -= dt;
  if (ship.fuel < 25 && !G.lowFuelWarned) {
    G.lowFuelWarned = true;
    log('WARNING: fuel low. Dock at a station to refuel.');
    synth.alarm();
  }
  if (ship.fuel > 30) G.lowFuelWarned = false;

  // --- docking
  G.docked = null;
  for (const st of stations) {
    st.spin += dt * 0.25;
    const d = dist(ship.x, ship.y, st.x, st.y);
    if (d < st.r + 34 && spd < 70) {
      G.docked = st;
      G.dockTimer += dt;
      ship.vx *= Math.max(0, 1 - 4 * dt);
      ship.vy *= Math.max(0, 1 - 4 * dt);
      ship.fuel = Math.min(100, ship.fuel + 42 * dt);
      ship.hull = Math.min(100, ship.hull + 26 * dt);
      if (ship.ore > 0) {
        const gain = ship.ore * 25;
        G.score += gain;
        log(`Sold ${ship.ore} ore at ${st.name}: +${gain} score.`);
        ship.ore = 0;
        synth.dock();
      }
      if (G.dockTimer > 0.4 && !st.greeted) {
        st.greeted = true;
        log(`Docked at ${st.name}. Refuelling and repairs running.`);
        synth.dock();
      }
    } else if (d > st.r + 90) {
      st.greeted = false;
    }
  }
  if (!G.docked) G.dockTimer = 0;

  // --- scanning & mining (hold E)
  const scanning = keys.has('scan') || G.shotScan;
  G.scanTarget = null;
  G.mineTarget = null;
  if (scanning && !G.docked) {
    // nearest unscanned planet in range
    let best = null, bestD = 1e9;
    for (const p of planets) {
      if (p.scanned) continue;
      const d = dist(ship.x, ship.y, p.x, p.y);
      if (d < p.r + 150 && d < bestD) { best = p; bestD = d; }
    }
    let anom = null;
    if (!best) {
      for (const a of anomalies) {
        if (a.scanned) continue;
        const d = dist(ship.x, ship.y, a.x, a.y);
        if (d < 170 && d < bestD) { anom = a; bestD = d; }
      }
    }
    const target = best || anom;
    if (target) {
      G.scanTarget = target;
      G.scanProgress += dt;
      if (Math.random() < dt * 6) synth.scanTick();
      if (Math.random() < dt * 8) {
        const a = Math.atan2(target.y - ship.y, target.x - ship.x);
        particles.push({
          x: ship.x + Math.cos(a) * 18, y: ship.y + Math.sin(a) * 18,
          vx: Math.cos(a) * 160, vy: Math.sin(a) * 160,
          life: 0.4, max: 0.4, color: '#7fe3ff', size: 1.6,
        });
      }
      if (G.scanProgress >= G.scanMax) {
        target.scanned = true;
        ship.data += target.data;
        G.score += target.data * 10;
        G.scanProgress = 0;
        G.shotScan = false;
        synth.scanDone();
        burst(target.x, target.y, '#7fe3ff', 26, 120, 0.8);
        if (target.name) log(`Scan complete: ${target.name} — ${target.data} data. (+${target.data * 10})`);
        if (ship.data >= DATA_GOAL && !gate.active) {
          gate.active = true;
          log('Survey complete: 100 data. The Vesper Gate is open!');
          synth.win();
        }
      }
    } else {
      // mine nearest asteroid with ore
      let ast = null, ad = 1e9;
      for (const a of asteroids) {
        if (a.ore <= 0) continue;
        const d = dist(ship.x, ship.y, a.x, a.y);
        if (d < a.r + 80 && d < ad) { ast = a; ad = d; }
      }
      if (ast) {
        G.mineTarget = ast;
        G.mineProgress += dt;
        if (Math.random() < dt * 10) synth.mineTick();
        if (Math.random() < dt * 12) {
          burst(ast.x, ast.y, '#ffd76a', 2, 90, 0.4);
        }
        if (G.mineProgress >= 0.9) {
          G.mineProgress = 0;
          ast.ore -= 1;
          ship.ore += 1;
          log(`Ore mined: ${ship.ore} units in hold.`);
        }
      } else {
        G.scanProgress = Math.max(0, G.scanProgress - dt * 2);
        G.mineProgress = 0;
      }
    }
  } else {
    G.scanProgress = Math.max(0, G.scanProgress - dt * 2);
    G.mineProgress = 0;
  }

  // --- gate win
  if (gate.active && dist(ship.x, ship.y, gate.x, gate.y) < gate.r * 0.8) winGame();
  gate.spin += dt * (gate.active ? 0.9 : 0.25);

  // --- asteroids drift + collisions
  for (const a of asteroids) {
    a.x += a.vx * dt; a.y += a.vy * dt; a.rot += a.vr * dt;
    if (a.x < 20 || a.x > WORLD - 20) a.vx *= -1;
    if (a.y < 20 || a.y > WORLD - 20) a.vy *= -1;
    const d = dist(ship.x, ship.y, a.x, a.y);
    if (d < a.r + 13 && ship.invuln <= 0 && G.screen === 'playing') {
      ship.hull -= 9;
      ship.invuln = 0.9;
      G.shake = 10;
      const nx = (ship.x - a.x) / (d || 1), ny = (ship.y - a.y) / (d || 1);
      ship.vx = nx * 190 + a.vx; ship.vy = ny * 190 + a.vy;
      burst(ship.x, ship.y, '#ff8a5c', 18, 160, 0.6);
      synth.hit();
      log(`Asteroid impact! Hull ${Math.max(0, Math.round(ship.hull))}.`);
      if (ship.hull <= 0) gameOver();
    }
  }

  // --- planet collision (soft bounce)
  for (const p of planets) {
    const d = dist(ship.x, ship.y, p.x, p.y);
    if (d < p.r + 12) {
      const nx = (ship.x - p.x) / (d || 1), ny = (ship.y - p.y) / (d || 1);
      ship.x = p.x + nx * (p.r + 12);
      ship.y = p.y + ny * (p.r + 12);
      const vn = ship.vx * nx + ship.vy * ny;
      if (vn < 0) {
        ship.vx -= 1.6 * vn * nx; ship.vy -= 1.6 * vn * ny;
        if (Math.abs(vn) > 130 && ship.invuln <= 0) {
          ship.hull -= 2; ship.invuln = 0.6; G.shake = 5;
          synth.hit();
          log(`Scraped ${p.name}. Hull ${Math.max(0, Math.round(ship.hull))}.`);
          if (ship.hull <= 0) gameOver();
        }
      }
    }
  }

  // --- particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    pt.x += pt.vx * dt; pt.y += pt.vy * dt;
    pt.vx *= (1 - 1.4 * dt); pt.vy *= (1 - 1.4 * dt);
    pt.life -= dt;
    if (pt.life <= 0) particles.splice(i, 1);
  }
  if (particles.length > 600) particles.splice(0, particles.length - 600);
  if (G.shake > 0) G.shake = Math.max(0, G.shake - 30 * dt);
}


// ------------------------------------------------------------------ render
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackground(cam, shx, shy) {
  ctx.fillStyle = '#04060d';
  ctx.fillRect(0, 0, W, H);
  // nebulae (world space, huge soft clouds)
  for (const n of nebulae) {
    const sx = n.x - cam.x + shx, sy = n.y - cam.y + shy;
    if (sx < -n.r || sx > W + n.r || sy < -n.r || sy > H + n.r) continue;
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, n.r);
    g.addColorStop(0, `hsla(${n.hue}, 70%, 45%, ${n.a})`);
    g.addColorStop(1, 'hsla(220, 70%, 20%, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx - n.r, sy - n.r, n.r * 2, n.r * 2);
  }
  // parallax stars
  const layers = [[starsFar, 0.12], [starsMid, 0.3], [starsNear, 0.55]];
  for (const [stars, depth] of layers) {
    for (const s of stars) {
      let sx = (s.x - cam.x * depth + shx) % W;
      let sy = (s.y - cam.y * depth + shy) % H;
      if (sx < 0) sx += W;
      if (sy < 0) sy += H;
      const tw = 0.55 + 0.45 * Math.sin(G.time * 1.6 + s.tw);
      ctx.globalAlpha = tw * (0.5 + depth * 0.5);
      ctx.fillStyle = '#dfe9ff';
      ctx.fillRect(sx, sy, s.r, s.r);
    }
  }
  ctx.globalAlpha = 1;
}

function drawPlanet(p, cam, shx, shy) {
  const sx = p.x - cam.x + shx, sy = p.y - cam.y + shy;
  if (sx < -p.r - 40 || sx > W + p.r + 40 || sy < -p.r - 40 || sy > H + p.r + 40) return;
  const t = PLANET_TYPES[p.type];
  // atmosphere
  const ag = ctx.createRadialGradient(sx, sy, p.r * 0.85, sx, sy, p.r * 1.35);
  ag.addColorStop(0, t.c1 + '55');
  ag.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = ag;
  ctx.beginPath(); ctx.arc(sx, sy, p.r * 1.35, 0, TAU); ctx.fill();
  // body
  const g = ctx.createRadialGradient(sx - p.r * 0.35, sy - p.r * 0.4, p.r * 0.1, sx, sy, p.r);
  g.addColorStop(0, t.c1);
  g.addColorStop(1, t.c2);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(sx, sy, p.r, 0, TAU); ctx.fill();
  // surface detail, clipped to the disc
  ctx.save();
  ctx.beginPath(); ctx.arc(sx, sy, p.r, 0, TAU); ctx.clip();
  ctx.fillStyle = t.land;
  if (p.type === 'gas') {
    for (let i = 0; i < 6; i++) {
      ctx.globalAlpha = 0.25 + (i % 2) * 0.2;
      ctx.fillRect(sx - p.r, sy - p.r + (i * p.r * 2) / 6, p.r * 2, p.r * 0.22);
    }
    ctx.globalAlpha = 1;
    // ring
    ctx.strokeStyle = 'rgba(232, 200, 144, 0.75)';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.ellipse(sx, sy, p.r * 1.5, p.r * 0.34, -0.35, 0, TAU); ctx.stroke();
  } else if (p.type === 'volcanic') {
    ctx.strokeStyle = 'rgba(255, 106, 31, 0.85)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 5; i++) {
      const a0 = p.seed + i * 1.3;
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(a0) * p.r * 0.2, sy + Math.sin(a0) * p.r * 0.2);
      ctx.lineTo(sx + Math.cos(a0 + 0.9) * p.r * 0.8, sy + Math.sin(a0 + 0.9) * p.r * 0.8);
      ctx.stroke();
    }
  } else if (p.type === 'ice') {
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 5; i++) {
      const a0 = p.seed + i * 2.1;
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(a0) * p.r * 0.3, sy + Math.sin(a0) * p.r * 0.3);
      ctx.lineTo(sx + Math.cos(a0 + 1.7) * p.r * 0.85, sy + Math.sin(a0 + 1.7) * p.r * 0.85);
      ctx.stroke();
    }
  } else {
    // land blobs / craters
    for (const c of p.craters) {
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.arc(sx + Math.cos(c.a) * c.d * p.r, sy + Math.sin(c.a) * c.d * p.r, c.r * p.r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (t.cloud) {
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 3;
      for (let i = 0; i < 3; i++) {
        const yy = sy - p.r * 0.5 + i * p.r * 0.5;
        ctx.beginPath();
        ctx.arc(sx, yy, p.r * 0.55, Math.PI * (0.15 + i * 0.2), Math.PI * (0.75 + i * 0.15));
        ctx.stroke();
      }
    }
  }
  // night side
  const sh = ctx.createRadialGradient(sx + p.r * 0.55, sy + p.r * 0.5, p.r * 0.2, sx + p.r * 0.3, sy + p.r * 0.3, p.r * 1.25);
  sh.addColorStop(0, 'rgba(2,4,12,0.55)');
  sh.addColorStop(0.6, 'rgba(2,4,12,0.18)');
  sh.addColorStop(1, 'rgba(2,4,12,0)');
  ctx.fillStyle = sh;
  ctx.beginPath(); ctx.arc(sx, sy, p.r, 0, TAU); ctx.fill();
  ctx.restore();
  // outline + label
  ctx.strokeStyle = p.scanned ? 'rgba(127,227,255,0.7)' : 'rgba(160,180,220,0.35)';
  ctx.lineWidth = p.scanned ? 2 : 1;
  ctx.beginPath(); ctx.arc(sx, sy, p.r, 0, TAU); ctx.stroke();
  ctx.fillStyle = p.scanned ? '#9fe8ff' : '#c8d4ea';
  ctx.font = 'bold 13px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(p.name.toUpperCase(), sx, sy - p.r - 10);
  if (!p.scanned) {
    ctx.fillStyle = '#ffd76a';
    ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText(`${p.data} DATA — HOLD E TO SCAN`, sx, sy + p.r + 18);
  } else {
    ctx.fillStyle = '#7fe3ff';
    ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText('✓ SCANNED', sx, sy + p.r + 18);
  }
  // scan ring
  if (G.scanTarget === p) {
    ctx.strokeStyle = '#7fe3ff';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.arc(sx, sy, p.r + 22, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawAnomaly(a, cam, shx, shy) {
  const sx = a.x - cam.x + shx, sy = a.y - cam.y + shy;
  if (sx < -60 || sx > W + 60 || sy < -60 || sy > H + 60) return;
  const pulse = 0.6 + 0.4 * Math.sin(G.time * 3);
  ctx.strokeStyle = a.scanned ? 'rgba(127,227,255,0.5)' : `rgba(255, 215, 106, ${0.5 + pulse * 0.4})`;
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(sx, sy, 16 + pulse * 4, 0, TAU); ctx.stroke();
  ctx.fillStyle = a.scanned ? '#9fe8ff' : '#ffd76a';
  ctx.font = 'bold 16px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('?', sx, sy + 6);
  ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText(a.scanned ? '✓ LOGGED' : `${a.name.toUpperCase()} — SCAN ME`, sx, sy + 30);
  if (G.scanTarget === a) {
    ctx.strokeStyle = '#7fe3ff';
    ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.arc(sx, sy, 30, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawStation(st, cam, shx, shy) {
  const sx = st.x - cam.x + shx, sy = st.y - cam.y + shy;
  if (sx < -120 || sx > W + 120 || sy < -120 || sy > H + 120) return;
  // dock ring
  ctx.strokeStyle = G.docked === st ? '#7dff9e' : 'rgba(127,227,255,0.55)';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath(); ctx.arc(sx, sy, st.r + 34, 0, TAU); ctx.stroke();
  ctx.setLineDash([]);
  // rotating ring
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(st.spin);
  ctx.strokeStyle = '#8fa8c8';
  ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(0, 0, st.r, 0, TAU); ctx.stroke();
  ctx.strokeStyle = '#dfe9ff';
  ctx.lineWidth = 3;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(0, 0, st.r, (i * Math.PI) / 2, (i * Math.PI) / 2 + 0.5);
    ctx.stroke();
  }
  ctx.restore();
  // hub
  const g = ctx.createRadialGradient(sx - 8, sy - 8, 2, sx, sy, st.r * 0.55);
  g.addColorStop(0, '#cfe0ff');
  g.addColorStop(1, '#33507a');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(sx, sy, st.r * 0.55, 0, TAU); ctx.fill();
  // blinking dock lights
  const blink = Math.sin(G.time * 4) > 0;
  ctx.fillStyle = blink ? '#ffd76a' : '#7a5a1e';
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.4;
    ctx.beginPath();
    ctx.arc(sx + Math.cos(a) * (st.r + 34), sy + Math.sin(a) * (st.r + 34), 3, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = '#c8d4ea';
  ctx.font = 'bold 13px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(st.name.toUpperCase(), sx, sy - st.r - 46);
  ctx.fillStyle = '#7dff9e';
  ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText(G.docked === st ? 'DOCKED — REFUEL / REPAIR / SELL ORE' : 'DOCK: FLY SLOW INTO THE RING', sx, sy + st.r + 52);
}

function drawGate(cam, shx, shy) {
  const sx = gate.x - cam.x + shx, sy = gate.y - cam.y + shy;
  if (sx < -160 || sx > W + 160 || sy < -160 || sy > H + 160) return;
  const active = gate.active;
  const glow = active ? 0.5 + 0.3 * Math.sin(G.time * 2.5) : 0.12;
  const gg = ctx.createRadialGradient(sx, sy, gate.r * 0.4, sx, sy, gate.r * 1.7);
  gg.addColorStop(0, active ? `rgba(255, 215, 106, ${glow})` : `rgba(255, 90, 60, ${glow})`);
  gg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gg;
  ctx.beginPath(); ctx.arc(sx, sy, gate.r * 1.7, 0, TAU); ctx.fill();
  ctx.strokeStyle = active ? '#ffd76a' : '#c85a44';
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(sx, sy, gate.r, 0, TAU); ctx.stroke();
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(sx, sy, gate.r * 0.72, 0, TAU); ctx.stroke();
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(gate.spin);
  ctx.strokeStyle = active ? '#fff3c4' : '#e08a76';
  ctx.lineWidth = 7;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(0, 0, gate.r, (i * Math.PI) / 2, (i * Math.PI) / 2 + 0.7);
    ctx.stroke();
  }
  ctx.restore();
  // portal disc
  const pg = ctx.createRadialGradient(sx, sy, 0, sx, sy, gate.r * 0.68);
  pg.addColorStop(0, active ? 'rgba(255, 240, 180, 0.85)' : 'rgba(40, 16, 12, 0.9)');
  pg.addColorStop(1, active ? 'rgba(255, 180, 80, 0.25)' : 'rgba(20, 8, 8, 0.4)');
  ctx.fillStyle = pg;
  ctx.beginPath(); ctx.arc(sx, sy, gate.r * 0.68, 0, TAU); ctx.fill();
  ctx.fillStyle = active ? '#ffe9a8' : '#d8a08f';
  ctx.font = 'bold 13px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('VESPER GATE', sx, sy - gate.r - 12);
  ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText(active ? 'OPEN — FLY IN TO FINISH' : `LOCKED — ${ship.data}/${DATA_GOAL} DATA`, sx, sy + gate.r + 20);
}

function drawAsteroid(a, cam, shx, shy) {
  const sx = a.x - cam.x + shx, sy = a.y - cam.y + shy;
  if (sx < -60 || sx > W + 60 || sy < -60 || sy > H + 60) return;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(a.rot);
  ctx.beginPath();
  const n = a.verts.length;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * TAU;
    const r = a.r * a.verts[i];
    if (i === 0) ctx.moveTo(Math.cos(ang) * r, Math.sin(ang) * r);
    else ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
  }
  ctx.closePath();
  ctx.fillStyle = `rgb(${a.shade}, ${a.shade - 12}, ${a.shade - 26})`;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
  if (a.ore > 0) {
    ctx.fillStyle = '#ffd76a';
    ctx.font = '10px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`◈ ${a.ore}`, sx, sy - a.r - 6);
  }
  if (G.mineTarget === a) {
    ctx.strokeStyle = '#ffd76a';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(sx, sy, a.r + 10, -Math.PI / 2, -Math.PI / 2 + (G.mineProgress / 0.9) * TAU); ctx.stroke();
  }
}

function drawShip(cam, shx, shy) {
  const sx = ship.x - cam.x + shx, sy = ship.y - cam.y + shy;
  if (ship.invuln > 0 && Math.floor(G.time * 14) % 2 === 0) return; // hit blink
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(ship.angle);
  if (ship.thrusting) {
    const fl = 16 + Math.random() * 10;
    const fg = ctx.createLinearGradient(-12, 0, -12 - fl, 0);
    fg.addColorStop(0, 'rgba(255, 200, 90, 0.95)');
    fg.addColorStop(1, 'rgba(255, 90, 40, 0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(-12, -5);
    ctx.lineTo(-12 - fl, 0);
    ctx.lineTo(-12, 5);
    ctx.closePath();
    ctx.fill();
  }
  // hull
  const hg = ctx.createLinearGradient(-14, 0, 16, 0);
  hg.addColorStop(0, '#8fa8c8');
  hg.addColorStop(0.5, '#e8f1ff');
  hg.addColorStop(1, '#5a76a0');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.moveTo(17, 0);
  ctx.lineTo(-12, -10);
  ctx.lineTo(-7, 0);
  ctx.lineTo(-12, 10);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#dfe9ff';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // cockpit
  ctx.fillStyle = '#16324f';
  ctx.beginPath(); ctx.arc(6, 0, 3.4, 0, TAU); ctx.fill();
  ctx.restore();
  // scan progress arc around the ship
  if (G.scanTarget) {
    ctx.strokeStyle = '#7fe3ff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(sx, sy, 26, -Math.PI / 2, -Math.PI / 2 + (G.scanProgress / G.scanMax) * TAU);
    ctx.stroke();
    ctx.fillStyle = '#7fe3ff';
    ctx.font = 'bold 11px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('SCANNING…', sx, sy - 34);
    // beam
    const tx = G.scanTarget.x - cam.x + shx, ty = G.scanTarget.y - cam.y + shy;
    ctx.strokeStyle = 'rgba(127,227,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 6]);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(tx, ty); ctx.stroke();
    ctx.setLineDash([]);
  }
  // nav marker
  if (G.nav) {
    const nx = G.nav.x - cam.x + shx, ny = G.nav.y - cam.y + shy;
    ctx.strokeStyle = 'rgba(255, 215, 106, 0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(nx, ny, 10, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(nx - 16, ny); ctx.lineTo(nx + 16, ny); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(nx, ny - 16); ctx.lineTo(nx, ny + 16); ctx.stroke();
  }
}

function drawParticles(cam, shx, shy) {
  for (const p of particles) {
    const sx = p.x - cam.x + shx, sy = p.y - cam.y + shy;
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.fillRect(sx - p.size / 2, sy - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
}

function offscreenArrows(cam) {
  const targets = [];
  if (!gate.active) {
    let best = null, bd = 1e9;
    for (const p of planets) {
      if (p.scanned) continue;
      const d = dist(ship.x, ship.y, p.x, p.y);
      if (d < bd) { best = p; bd = d; }
    }
    if (best) targets.push({ x: best.x, y: best.y, label: best.name.toUpperCase(), color: '#ffd76a' });
  } else {
    targets.push({ x: gate.x, y: gate.y, label: 'VESPER GATE', color: '#ffd76a' });
  }
  if (ship.fuel < 30) {
    let best = null, bd = 1e9;
    for (const s of stations) {
      const d = dist(ship.x, ship.y, s.x, s.y);
      if (d < bd) { best = s; bd = d; }
    }
    if (best) targets.push({ x: best.x, y: best.y, label: best.name.toUpperCase() + ' — FUEL', color: '#7dff9e' });
  }
  for (const t of targets) {
    const sx = t.x - cam.x, sy = t.y - cam.y;
    if (sx > 0 && sx < W && sy > 0 && sy < H) continue;
    const cx = W / 2, cy = H / 2;
    const a = Math.atan2(sy - cy, sx - cx);
    const ex = clamp(cx + Math.cos(a) * (W / 2 - 30), 30, W - 30);
    const ey = clamp(cy + Math.sin(a) * (H / 2 - 30), 70, H - 30);
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(a);
    ctx.fillStyle = t.color;
    ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-8, -8); ctx.lineTo(-8, 8); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = t.color;
    ctx.font = 'bold 11px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${t.label} ${Math.round(dist(ship.x, ship.y, t.x, t.y))}m`, ex, ey + 24);
  }
}

// --------------------------------------------------------------------- HUD
function bar(x, y, w, h, frac, color, label, text) {
  ctx.fillStyle = 'rgba(4, 10, 22, 0.72)';
  rr(x, y, w, h, 4); ctx.fill();
  ctx.fillStyle = color;
  rr(x + 2, y + 2, Math.max(0, (w - 4) * clamp(frac, 0, 1)), h - 4, 3); ctx.fill();
  ctx.fillStyle = '#e8f1ff';
  ctx.font = 'bold 12px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(label, x + 6, y + h / 2 + 4);
  ctx.textAlign = 'right';
  ctx.fillText(text, x + w - 6, y + h / 2 + 4);
  ctx.textAlign = 'left';
}

function drawHUD() {
  // top bar
  ctx.fillStyle = 'rgba(4, 10, 22, 0.55)';
  ctx.fillRect(0, 0, W, 54);
  bar(12, 12, 200, 18, ship.fuel / 100, ship.fuel < 25 ? '#ff5a3c' : '#ffb347', 'FUEL', `${Math.round(ship.fuel)}`);
  bar(12, 34, 200, 18, ship.hull / 100, ship.hull < 30 ? '#ff5a3c' : '#7dff9e', 'HULL', `${Math.round(ship.hull)}`);
  bar(228, 12, 220, 18, ship.data / DATA_GOAL, '#7fe3ff', 'DATA', `${ship.data}/${DATA_GOAL}`);
  bar(228, 34, 220, 18, Math.min(1, ship.ore / 12), '#ffd76a', 'ORE', `${ship.ore}`);
  ctx.fillStyle = '#e8f1ff';
  ctx.font = 'bold 15px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`SCORE ${G.score}`, 470, 26);
  const t = Math.floor(G.elapsed);
  ctx.fillText(`TIME ${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, 470, 46);
  ctx.textAlign = 'right';
  ctx.fillStyle = gate.active ? '#ffd76a' : '#8fa8c8';
  ctx.fillText(gate.active ? '◈ GATE OPEN — FLY IN!' : '○ GATE LOCKED', W - 12, 26);
  ctx.fillStyle = '#8fa8c8';
  ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText(G.muted ? 'MUTED (M)' : 'M: SOUND', W - 12, 46);
  ctx.textAlign = 'left';

  drawMinimap();
  drawLog();
  // bottom hint
  ctx.fillStyle = 'rgba(200, 212, 234, 0.75)';
  ctx.font = '12px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('W thrust · A/D rotate · S brake · E scan / mine (hold) · P pause · H help · click: nav marker', W / 2, H - 12);
  ctx.textAlign = 'left';
}

function drawMinimap() {
  const mx = 12, my = 64, ms = 168;
  const s = ms / WORLD;
  ctx.fillStyle = 'rgba(4, 10, 22, 0.72)';
  ctx.fillRect(mx - 4, my - 16, ms + 8, ms + 24);
  ctx.strokeStyle = 'rgba(160,180,220,0.5)';
  ctx.lineWidth = 1;
  ctx.strokeRect(mx - 4, my - 16, ms + 8, ms + 24);
  ctx.fillStyle = '#c8d4ea';
  ctx.font = 'bold 10px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('SECTOR MAP', mx, my - 6);
  for (const p of planets) {
    ctx.fillStyle = p.scanned ? '#7fe3ff' : PLANET_TYPES[p.type].c1;
    ctx.beginPath(); ctx.arc(mx + p.x * s, my + p.y * s, p.scanned ? 2 : 3, 0, TAU); ctx.fill();
  }
  for (const a of anomalies) {
    if (a.scanned) continue;
    ctx.fillStyle = '#ffd76a';
    ctx.fillRect(mx + a.x * s - 2, my + a.y * s - 2, 4, 4);
  }
  for (const st of stations) {
    ctx.fillStyle = '#7dff9e';
    ctx.fillRect(mx + st.x * s - 3, my + st.y * s - 3, 6, 6);
  }
  ctx.fillStyle = gate.active ? '#ffd76a' : '#c85a44';
  ctx.save();
  ctx.translate(mx + gate.x * s, my + gate.y * s);
  ctx.rotate(Math.PI / 4);
  ctx.fillRect(-4, -4, 8, 8);
  ctx.restore();
  // ship
  ctx.save();
  ctx.translate(mx + ship.x * s, my + ship.y * s);
  ctx.rotate(ship.angle);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -4); ctx.lineTo(-4, 4); ctx.closePath(); ctx.fill();
  ctx.restore();
  // view rect
  const cam = camera();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.strokeRect(mx + cam.x * s, my + cam.y * s, W * s, H * s);
}

function drawLog() {
  const lx = W - 332, ly = 64, lw = 320;
  ctx.fillStyle = 'rgba(4, 10, 22, 0.66)';
  ctx.fillRect(lx, ly, lw, 20 + G.log.length * 17);
  ctx.fillStyle = '#c8d4ea';
  ctx.font = 'bold 10px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('MISSION LOG', lx + 8, ly + 13);
  ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
  G.log.forEach((line, i) => {
    ctx.fillStyle = i === 0 ? '#ffe9a8' : 'rgba(200, 212, 234, 0.85)';
    ctx.fillText(line.slice(0, 44), lx + 8, ly + 32 + i * 17);
  });
}

// ------------------------------------------------------------------ screens
function overlayPanel() {
  ctx.fillStyle = 'rgba(3, 6, 14, 0.78)';
  ctx.fillRect(0, 0, W, H);
}

function drawTitle() {
  overlayPanel();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd76a';
  ctx.font = 'bold 68px system-ui, sans-serif';
  ctx.fillText('VESPER REACH', W / 2, 150);
  ctx.fillStyle = '#7fe3ff';
  ctx.font = 'bold 22px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('— SURVEY THE UNKNOWN —', W / 2, 190);
  ctx.fillStyle = '#dfe9ff';
  ctx.font = '15px ui-monospace, Menlo, Consolas, monospace';
  const lines = [
    'Seven planets wait in the Vesper Reach. Scan them all, log 100 survey data,',
    'and the ancient Vesper Gate will open. Dock at stations to refuel, repair,',
    'and sell ore. Mind the asteroids — hull damage is permanent out here.',
  ];
  lines.forEach((l, i) => ctx.fillText(l, W / 2, 240 + i * 24));
  ctx.fillStyle = '#9fe8ff';
  ctx.font = 'bold 15px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('HOW TO FLY', W / 2, 350);
  ctx.fillStyle = '#c8d4ea';
  ctx.font = '14px ui-monospace, Menlo, Consolas, monospace';
  const controls = [
    'W / ↑  thrust      A / D  rotate      S / ↓  brake',
    'E (hold)  scan planet · mine asteroid · hold near a station to dock',
    'Mouse click  set a nav marker      P pause      H help      M sound',
  ];
  controls.forEach((l, i) => ctx.fillText(l, W / 2, 380 + i * 24));
  ctx.fillStyle = '#ffd76a';
  ctx.font = 'bold 20px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('PRESS ENTER OR CLICK TO LAUNCH', W / 2, 500);
  ctx.fillStyle = '#8fa8c8';
  ctx.font = '12px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('7 planets · 2 stations · 3 anomalies · 1 gate · no network, no install', W / 2, 560);
  ctx.textAlign = 'left';
}

function drawHelp() {
  ctx.fillStyle = 'rgba(3, 6, 14, 0.85)';
  ctx.fillRect(W / 2 - 330, 120, 660, 400);
  ctx.strokeStyle = '#7fe3ff';
  ctx.lineWidth = 2;
  ctx.strokeRect(W / 2 - 330, 120, 660, 400);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#7fe3ff';
  ctx.font = 'bold 20px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('HOW TO PLAY', W / 2, 155);
  ctx.fillStyle = '#dfe9ff';
  ctx.font = '14px ui-monospace, Menlo, Consolas, monospace';
  const rows = [
    'GOAL — scan all 7 planets (100 data) to open the Vesper Gate, then fly in.',
    '',
    'W / ↑  thrust          A / D  rotate          S / ↓  brake',
    'E (hold)  scan a planet or anomaly when close · mine an asteroid when close',
    'Dock  fly slowly into a station ring: fuel + hull refill, ore auto-sells',
    'Mouse  click anywhere to drop a nav marker',
    '',
    'Fuel runs out if you thrust all the time — dock before it hits zero.',
    'Asteroids hurt (hull −9). Planets are solid. Hull 0 = survey over.',
    'Anomalies (?) hide 8 bonus data each. Ore sells for 25 score each.',
  ];
  rows.forEach((l, i) => ctx.fillText(l, W / 2, 190 + i * 26));
  ctx.fillStyle = '#ffd76a';
  ctx.font = 'bold 14px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('Press H to close', W / 2, 495);
  ctx.textAlign = 'left';
}

function drawEnd(win) {
  overlayPanel();
  ctx.textAlign = 'center';
  if (win) {
    ctx.fillStyle = '#ffd76a';
    ctx.font = 'bold 54px system-ui, sans-serif';
    ctx.fillText('GATE CROSSED', W / 2, 220);
    ctx.fillStyle = '#7fe3ff';
    ctx.font = 'bold 20px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText('SURVEY COMPLETE — THE VESPER REACH IS CHARTED', W / 2, 260);
  } else {
    ctx.fillStyle = '#ff5a3c';
    ctx.font = 'bold 54px system-ui, sans-serif';
    ctx.fillText('SHIP LOST', W / 2, 220);
    ctx.fillStyle = '#dfe9ff';
    ctx.font = 'bold 18px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText('Hull destroyed. The survey ends here.', W / 2, 260);
  }
  const t = Math.floor(G.elapsed);
  ctx.fillStyle = '#e8f1ff';
  ctx.font = '17px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText(`SCORE  ${G.score}`, W / 2, 330);
  ctx.fillText(`DATA   ${ship.data} / ${DATA_GOAL}`, W / 2, 360);
  ctx.fillText(`TIME   ${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, W / 2, 390);
  ctx.fillText(`ORE IN HOLD  ${ship.ore}`, W / 2, 420);
  const blink = Math.sin(G.time * 4) > -0.2;
  if (blink) {
    ctx.fillStyle = '#ffd76a';
    ctx.font = 'bold 19px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText('PRESS R TO FLY AGAIN', W / 2, 490);
  }
  ctx.textAlign = 'left';
}

// -------------------------------------------------------------------- main
function render() {
  const cam = camera();
  const shx = G.shake ? (Math.random() - 0.5) * G.shake : 0;
  const shy = G.shake ? (Math.random() - 0.5) * G.shake : 0;
  drawBackground(cam, shx, shy);
  for (const p of planets) drawPlanet(p, cam, shx, shy);
  for (const a of anomalies) drawAnomaly(a, cam, shx, shy);
  for (const st of stations) drawStation(st, cam, shx, shy);
  drawGate(cam, shx, shy);
  for (const a of asteroids) drawAsteroid(a, cam, shx, shy);
  drawParticles(cam, shx, shy);
  if (G.screen !== 'title') drawShip(cam, shx, shy);
  if (G.screen === 'playing' || G.screen === 'paused') {
    offscreenArrows(cam);
    drawHUD();
    if (G.help) drawHelp();
    if (G.screen === 'paused') {
      overlayPanel();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e8f1ff';
      ctx.font = 'bold 44px system-ui, sans-serif';
      ctx.fillText('PAUSED', W / 2, 330);
      ctx.fillStyle = '#8fa8c8';
      ctx.font = '16px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillText('Press P to resume · H for help', W / 2, 370);
      ctx.textAlign = 'left';
    }
  } else if (G.screen === 'title') {
    drawTitle();
  } else if (G.screen === 'over') {
    drawEnd(false);
  } else if (G.screen === 'win') {
    drawEnd(true);
  }
}

let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

// ------------------------------------------------------- debug / test hooks
window.__vesper = { G, ship, planets, stations, asteroids, gate, errors };
window.__vesperTest = {
  warp(x, y) { ship.x = x; ship.y = y; ship.vx = 0; ship.vy = 0; },
  warpToPlanet(i) { const p = planets[i]; ship.x = p.x + 40; ship.y = p.y - p.r - 60; ship.vx = 0; ship.vy = 0; },
  warpToStation(i) { const s = stations[i]; ship.x = s.x; ship.y = s.y; ship.vx = 0; ship.vy = 0; },
  warpToGate() { ship.x = gate.x - 60; ship.y = gate.y; ship.vx = 0; ship.vy = 0; },
  setData(v) { ship.data = v; if (v >= DATA_GOAL && !gate.active) { gate.active = true; } },
  setFuel(v) { ship.fuel = v; },
  setHull(v) { ship.hull = v; },
  start: startGame,
};

applyShot();
requestAnimationFrame(frame);
