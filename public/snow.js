// The winter scene on the start screen, December to February. Everything is drawn in code on two canvases:
// falling snow behind the page, and the snow on the message box with snowballs to stack.
// Two stacked balls become a snowman, three become a snowman on a sled.
(() => {
  if (![11, 0, 1].includes(new Date().getMonth())) return;
  const $ = i => document.getElementById(i), main = document.querySelector('main'), form = $('form'), btn = $('snowBtn');
  const still = matchMedia('(prefers-reduced-motion:reduce)');
  const layer = (id, css) => { const c = document.createElement('canvas'); c.id = id; c.setAttribute('aria-hidden', 'true'); c.style.cssText = css; return c; };
  const back = layer('snow', ''), front = layer('drift', 'position:absolute;left:0;pointer-events:none;z-index:1');
  main.prepend(back); main.append(front);
  const b = back.getContext('2d'), g = front.getContext('2d');
  const UP = 250, DOWN = 26, MAX = 6, TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), mix = (a, z, t) => a + (z - a) * t, rnd = (lo, hi) => lo + Math.random() * (hi - lo);
  let on = true, W = 0, X = 0, S = 1, flakes = [], puffs = [], tracks = [], stacks = [], held = null, tap = null, clock = 0, dark = false, began = false;
  try { on = localStorage.getItem('ext-snow') !== 'off'; } catch {}

  /* Shapes */
  const SIZES = [[27], [30, 21], [31, 23.500, 17.500]];
  const radius = (s, i) => SIZES[s.balls.length - 1][i] * S;
  const ball = i => ({ r: SIZES[0][0] * S, seed: i * 1.700 + 1, spin: rnd(0, TAU) });
  const top = x => -9 * S - 2 * Math.sin(x / 47 + 1) - 1.600 * Math.sin(x / 19 + 2) - 1.200 * Math.sin(x / 101); // the snow surface above the box edge
  const lift = s => s.balls.length === 3 ? 15 * S * pop(s, 5) : 0;
  const centres = s => { let y = s.y - lift(s); return s.balls.map((q, i) => { y -= i ? (s.balls[i - 1].r + q.r) * .8 : q.r; return y; }); };
  // Parts arrive one after another: 0 eyes, 1 carrot, 2 smile, 3 buttons, 4 arms, 5 sled.
  const pop = (s, n) => { const t = clamp((s.dress * 7.500 - n) / 1.600, 0, 1); return t && 1 + 2.200 * (t - 1) ** 3 + 1.200 * (t - 1) ** 2; };
  const puff = (x, y, n = 9) => { if (!still.matches) for (let i = 0; i < n; i++) puffs.push({ x, y, vx: rnd(-55, 55), vy: rnd(-70, 5), r: rnd(1, 3) * S, t: rnd(.35, .7) }); };
  const make = (x, y, balls) => ({ x, y, vx: 0, vy: 0, balls, calm: 0, dress: 0, stage: 0, dir: 1, face: 1, tilt: 0 });
  const undress = s => { if (s.dress) { const y = centres(s); s.balls.forEach((q, i) => puff(s.x, y[i], 6)); } s.dress = s.stage = s.calm = 0; };

  /* Size and place */
  function fit() {
    const k = Math.min(devicePixelRatio || 1, 2), w = main.clientWidth, h = main.clientHeight;
    if (!w || !form.offsetWidth) return;
    const old = W;
    W = form.offsetWidth; X = form.offsetLeft; S = clamp(W / 720, .74, 1);
    back.width = w * k; back.height = h * k; b.setTransform(k, 0, 0, k, 0, 0);
    front.width = w * k; front.height = (UP + DOWN) * k; front.style.width = w + 'px'; front.style.height = UP + DOWN + 'px';
    g.setTransform(k, 0, 0, k, X * k, UP * k); // 0,0 is the top left corner of the message box
    flakes = Array.from({ length: Math.min(110, w * h / 8500 | 0) }, () => { const z = Math.random() ** 2; return { x: rnd(0, w), y: rnd(0, h), z, r: .9 + z * 2.200, v: 10 + z * 26, p: rnd(0, TAU) }; });
    if (!began) { began = true; stacks = [.66, .79, .92].map((p, i) => make(W * p, top(W * p), [ball(i)])); }
    else if (old !== W) for (const s of stacks) s.x *= W / old;
  }
  const place = () => { const t = form.offsetTop - UP + 'px'; if (front.style.top !== t) front.style.top = t; if (form.offsetWidth !== W || form.offsetLeft !== X) fit(); };
  // A sled keeps clear of the greeting: beside it, unless the greeting is high enough to pass under.
  function run(s) {
    const lo = 42 * S, hi = W - 42 * S, a = $('greet').getBoundingClientRect(), f = form.getBoundingClientRect();
    if (f.top - a.bottom > 150 * S) return [lo, hi];
    const from = a.right - f.left + 50 * S;
    return hi - from > 60 ? [from, hi] : [lo, hi];
  }

  /* Movement */
  function step(dt) {
    clock += dt;
    for (const s of stacks) {
      s.balls.forEach((q, i) => { q.r += (radius(s, i) - q.r) * Math.min(1, dt * 12); });
      const n = s.balls.length, r = s.balls[0].r;
      if (s === held) { s.tilt = mix(s.tilt, clamp((held.tx - s.x) / 90, -.25, .25), .2); s.x += (held.tx - s.x) * Math.min(1, dt * 22); s.y += (held.ty - s.y) * Math.min(1, dt * 22); continue; }
      const ground = top(s.x), sled = n === 3 && s.dress >= 1;
      s.vy += 1500 * dt; s.y += s.vy * dt;
      const under = s.vy > 0 && landing(s);
      if (under) { join(under, s); return step(0); }
      const air = s.y < ground - 1;
      if (s.y >= ground) { if (s.vy > 130) puff(s.x, ground, 7); s.y = ground; s.vy = s.vy > 130 ? -s.vy * .28 : 0; }
      if (sled && !still.matches) {
        const [lo, hi] = run(s);
        if (s.x < lo) s.dir = 1; if (s.x > hi) s.dir = -1;
        s.vx += (s.dir * 26 - s.vx) * Math.min(1, dt * 2.500);
        const last = tracks.at(-1); if (!last || Math.abs(last.x - s.x) > 3) tracks.push({ x: s.x, t: 6 });
      } else if (!air) s.vx *= Math.exp(-dt * (n > 1 ? 9 : 1.900));
      s.face += (s.dir - s.face) * Math.min(1, dt * 5);
      s.x += s.vx * dt; if (n === 1) s.balls[0].spin += s.vx * dt / r;
      if (s.x < r) { s.x = r; s.vx = Math.abs(s.vx) * .4; } if (s.x > W - r) { s.x = W - r; s.vx = -Math.abs(s.vx) * .4; }
      s.tilt = mix(s.tilt, sled && !still.matches ? Math.sin(clock * 2.600) * .022 : 0, Math.min(1, dt * 8));
      s.calm = !air && (sled || Math.abs(s.vx) < 12) ? s.calm + dt : 0;
      if (n > 1 && s.calm > .5) {
        s.dress = still.matches ? 1 : Math.min(1, s.dress + dt / 1.250);
        const stage = Math.floor(s.dress * 7.500), y = centres(s);
        if (stage > s.stage) { s.stage = stage; if (stage < (n === 3 ? 7 : 6)) puff(s.x, y[[n - 1, n - 1, n - 1, n - 1, n - 2, n - 2, 0][stage]], 4); }
      }
    }
    // Things on the snow push each other apart.
    for (let i = 0; i < stacks.length; i++) for (let j = i + 1; j < stacks.length; j++) {
      let l = stacks[i], q = stacks[j]; if (l === held || q === held) continue;
      if (l.x > q.x) [l, q] = [q, l];
      const wide = s => s.balls[0].r * (s.balls.length === 3 ? 1.350 : 1), gap = wide(l) + wide(q) - (q.x - l.x);
      if (gap <= 0 || Math.abs(l.y - q.y) > l.balls[0].r + q.balls[0].r) continue;
      const ml = l.balls.length ** 2, mq = q.balls.length ** 2, share = mq / (ml + mq), v = l.vx - q.vx;
      l.x -= gap * share; q.x += gap * (1 - share);
      if (v > 0) { l.vx -= v * 1.300 * share; q.vx += v * 1.300 * (1 - share); }
      if (l.balls.length === 3 && l.dir > 0) l.dir = -1; if (q.balls.length === 3 && q.dir < 0) q.dir = 1;
    }
    for (const p of puffs) { p.t -= dt; p.vy += 190 * dt; p.x += p.vx * dt; p.y += p.vy * dt; } puffs = puffs.filter(p => p.t > 0);
    for (const t of tracks) t.t -= dt; tracks = tracks.filter(t => t.t > 0);
    const w = main.clientWidth, h = main.clientHeight;
    if (!still.matches) for (const f of flakes) { f.y += f.v * dt; f.p += dt; f.x += Math.sin(f.p) * (4 + f.z * 9) * dt; if (f.y > h + 4) { f.y = -4; f.x = rnd(0, w); } }
  }
  const head = s => { const y = centres(s), n = s.balls.length - 1; return y[n] - s.balls[n].r; };
  const near = (o, s, reach) => o !== s && o.balls.length + s.balls.length <= 3 && Math.abs(o.x - s.x) < o.balls[0].r * reach;
  const landing = s => stacks.find(o => o !== held && near(o, s, .85) && s.y >= head(o) && s.y - s.balls[0].r < head(o) + o.balls.at(-1).r);
  function join(o, s) {
    undress(o); undress(s); puff(o.x, head(o), 8);
    o.balls.push(...s.balls); stacks = stacks.filter(q => q !== s); o.vx = 0; o.dir = o.x > W / 2 ? -1 : 1;
  }

  /* Drawing */
  const grain = (() => { const c = document.createElement('canvas'); c.width = c.height = 96; const x = c.getContext('2d'); for (let i = 0; i < 620; i++) { x.fillStyle = i % 3 ? 'rgba(96,116,142,.13)' : 'rgba(255,255,255,.55)'; x.fillRect(rnd(0, 96), rnd(0, 96), 1.100, 1.100); } return g.createPattern(c, 'repeat'); })();
  const tone = () => dark ? ['#fbfbf9', '#e3e6ea', '#aeb8c6'] : ['#ffffff', '#eaf1f8', '#b3c6da'];
  function sphere(x, y, q) {
    const r = q.r, c = tone(), p = new Path2D();
    for (let a = 0; a <= 40; a++) { const t = a / 40 * TAU, e = r * (1 + .014 * Math.sin(t * 3 + q.seed + q.spin) + .010 * Math.sin(t * 5 + q.seed * 2 + q.spin)); p.lineTo(x + Math.cos(t) * e, y + Math.sin(t) * e); }
    const f = g.createRadialGradient(x - r * .38, y - r * .45, r * .1, x - r * .1, y - r * .1, r * 1.250);
    f.addColorStop(0, c[0]); f.addColorStop(.55, c[1]); f.addColorStop(1, c[2]);
    g.fillStyle = f; g.fill(p);
    g.save(); g.clip(p); g.translate(x, y); g.rotate(q.spin); g.fillStyle = grain; g.fillRect(-r * 1.200, -r * 1.200, r * 2.400, r * 2.400); g.restore();
    g.strokeStyle = dark ? 'rgba(20,28,40,.18)' : 'rgba(96,124,156,.42)'; g.lineWidth = 1; g.stroke(p);
  }
  const shade = (x, y, w, h, a) => { g.fillStyle = `rgba(52,74,104,${a})`; g.beginPath(); g.ellipse(x, y, w, h, 0, 0, TAU); g.fill(); };
  function stone(x, y, r) { if (r <= 0) return; const f = g.createRadialGradient(x - r * .4, y - r * .4, 0, x, y, r); f.addColorStop(0, '#6d7480'); f.addColorStop(1, '#22262d'); g.fillStyle = f; g.beginPath(); g.ellipse(x, y, r, r * .9, .3, 0, TAU); g.fill(); }
  function twig(x, y, side, grow, wave) {
    if (grow <= 0) return;
    g.save(); g.translate(x, y); g.scale(side * grow * S, grow * S); g.rotate(wave);
    for (const [col, off, k] of [['#5a3a22', 0, 1], ['#93663f', -.8, .4]]) {
      g.strokeStyle = col; g.lineCap = g.lineJoin = 'round';
      const line = (w, ...p) => { g.lineWidth = w * k; g.beginPath(); g.moveTo(p[0], p[1] + off); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1] + off); g.stroke(); };
      line(3.200, -3, 2, 9, -4, 17, -9, 27, -18); line(2.200, 17, -9, 28, -9); line(2, 22, -13.500, 22, -23); line(1.700, 9, -4, 13, -12);
    }
    g.restore();
  }
  function sled(s, k) {
    g.save(); g.translate(s.x, s.y); g.scale(s.face * k * S || .01, k * S);
    g.lineCap = 'round';
    g.strokeStyle = '#8a5a34'; g.lineWidth = 1.600; g.beginPath(); g.moveTo(47, -15); g.quadraticCurveTo(66, 6, 74, -8); g.stroke(); // rope
    g.lineWidth = 3.200; g.strokeStyle = '#8f5e36'; for (const x of [-26, 0, 24]) { g.beginPath(); g.moveTo(x, -13); g.lineTo(x, -2); g.stroke(); }
    for (const [c, w, y] of [['#a81f1f', 4, 0], ['#ef5a4c', 1.300, -.9]]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(-42, -1 + y); g.lineTo(34, -1 + y); g.bezierCurveTo(50, -1 + y, 57, -14 + y, 48, -20 + y); g.bezierCurveTo(43, -23 + y, 39, -17 + y, 43, -14 + y); g.stroke(); }
    const f = g.createLinearGradient(0, -18, 0, -11); f.addColorStop(0, '#d99a5f'); f.addColorStop(1, '#a4673a'); g.fillStyle = f; g.beginPath(); g.roundRect(-44, -18, 88, 7, 3.500); g.fill();
    g.strokeStyle = 'rgba(90,50,20,.45)'; g.lineWidth = .8; g.beginPath(); g.moveTo(-40, -14.500); g.lineTo(40, -14.500); g.stroke();
    g.restore();
  }
  function draw(s) {
    const y = centres(s), n = s.balls.length, at = i => pop(s, i), high = clamp(1 + (s.y - top(s.x)) / 160, .15, 1);
    shade(s.x + 3, top(s.x) + 2, s.balls[0].r * (n === 3 && s.dress ? 1.500 : .95) * high, 3.500 * S, .3 * high);
    g.save(); g.translate(s.x, s.y); g.rotate(s.tilt); g.translate(-s.x, -s.y);
    if (n === 3 && at(5) > 0) sled(s, at(5));
    const mid = n - 2, my = n > 1 && y[mid], mr = n > 1 && s.balls[mid].r, wave = n === 3 && s.dress >= 1 && !still.matches ? Math.sin(clock * 5) * .22 - .2 : 0;
    if (n > 1) { twig(s.x - mr * .84, my - mr * .22, -1, at(4), 0); }
    s.balls.forEach((q, i) => { sphere(s.x, y[i], q); if (i < n - 1) { g.save(); g.beginPath(); g.arc(s.x, y[i], q.r, 0, TAU); g.clip(); shade(s.x + 1, y[i + 1] + s.balls[i + 1].r * .93, s.balls[i + 1].r * .8, 4 * S, .2); g.restore(); } });
    if (n > 1) {
      twig(s.x + mr * .84, my - mr * .22, 1, at(4), wave);
      const r = s.balls[n - 1].r, x = s.x + r * .14 * s.face, h = y[n - 1];
      for (const i of [-1, 1]) stone(x + i * r * .34, h - r * .24, r * .125 * at(0));
      for (let i = -2; i <= 2; i++) stone(x + i * r * .19, h + r * (.52 - .055 * i * i), r * .075 * at(2));
      const k = at(1);
      if (k > 0) { const d = s.face < 0 ? -1 : 1, f = g.createLinearGradient(0, h - r * .15, 0, h + r * .22); f.addColorStop(0, '#ffa64d'); f.addColorStop(1, '#e0611a'); g.fillStyle = f; g.beginPath(); g.moveTo(x, h - r * .13 * k); g.quadraticCurveTo(x + d * r * .5 * k, h - r * .08, x + d * r * 1.020 * k, h + r * .17); g.quadraticCurveTo(x + d * r * .4 * k, h + r * .2, x, h + r * .19 * k); g.fill(); g.beginPath(); g.arc(x, h + r * .03, r * .16 * k, 0, TAU); g.fill(); g.strokeStyle = 'rgba(150,60,10,.5)'; g.lineWidth = .9; g.beginPath(); for (const e of [.3, .55]) { g.moveTo(x + d * r * e * k, h - r * .06); g.lineTo(x + d * r * (e + .03) * k, h + r * .06); } g.stroke(); }
      for (const i of [-1, 0, 1]) stone(s.x + mr * .07 * s.face, my + mr * (.06 + i * .36), mr * .1 * at(3));
      if (n === 3) stone(s.x + s.balls[0].r * .06 * s.face, y[0] - s.balls[0].r * .22, s.balls[0].r * .085 * at(3)), stone(s.x + s.balls[0].r * .06 * s.face, y[0] + s.balls[0].r * .16, s.balls[0].r * .085 * at(3));
    }
    g.restore();
  }
  function paint() {
    const w = main.clientWidth, h = main.clientHeight; dark = document.documentElement.dataset.look === 'dark';
    b.clearRect(0, 0, w, h);
    for (const f of flakes) { b.globalAlpha = .3 + f.z * .5; b.fillStyle = dark ? '#dfe5ec' : '#9dbbdc'; b.beginPath(); b.arc(f.x, f.y, f.r, 0, TAU); b.fill(); }
    b.globalAlpha = 1;
    g.clearRect(-X, -UP, w, UP + DOWN);
    // The drift: a soft bank with rounded ends that hangs a little over the edge of the box
    const c = tone(), p = new Path2D(), low = x => 6 * S + 2.200 * Math.sin(x / 33) + 1.500 * Math.sin(x / 13 + 1);
    p.moveTo(-4, 5); p.quadraticCurveTo(-6, top(0) + 2, 16, top(16)); for (let x = 20; x <= W - 16; x += 4) p.lineTo(x, top(x)); p.quadraticCurveTo(W + 6, top(W) + 2, W + 4, 5);
    p.quadraticCurveTo(W + 2, 12, W - 10, low(W - 10)); for (let x = W - 14; x >= 10; x -= 4) p.lineTo(x, low(x)); p.quadraticCurveTo(-2, 12, -4, 5); p.closePath();
    g.save(); g.shadowColor = dark ? 'rgba(0,0,0,.45)' : 'rgba(70,100,140,.28)'; g.shadowBlur = 9; g.shadowOffsetY = 3;
    const f = g.createLinearGradient(0, -14 * S, 0, 10 * S); f.addColorStop(0, c[0]); f.addColorStop(.6, c[1]); f.addColorStop(1, c[2]); g.fillStyle = f; g.fill(p); g.restore();
    g.fillStyle = grain; g.fill(p); if (!dark) { g.strokeStyle = 'rgba(96,124,156,.4)'; g.lineWidth = 1; g.stroke(p); }
    for (const t of tracks) { g.fillStyle = `rgba(92,118,150,${.26 * Math.min(1, t.t / 3)})`; g.fillRect(t.x - 2, top(t.x) + 2.500, 4, 1.400); }
    for (const s of stacks) if (s !== held) draw(s); if (held) draw(held);
    for (const q of puffs) { g.globalAlpha = Math.min(1, q.t * 3); g.fillStyle = dark ? '#f4f6f8' : '#c3d6ea'; g.beginPath(); g.arc(q.x, q.y, q.r, 0, TAU); g.fill(); } g.globalAlpha = 1;
  }

  /* Hands */
  const visible = () => on && main.classList.contains('home') && !main.classList.contains('paged');
  const point = e => { const r = form.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function hit(x, y) { for (const s of [...stacks].reverse()) { const c = centres(s); for (let i = c.length - 1; i >= 0; i--) if (Math.hypot(x - s.x, y - c[i]) < s.balls[i].r + 4) return [s, i]; } return null; }
  const bank = (x, y) => x > 0 && x < W && y > top(x) - 5 && y < 8;
  const free = e => visible() && (e.target === main || (main.contains(e.target) && !e.target.closest('button,a,input,textarea,select,header')));
  addEventListener('pointerdown', e => {
    if (e.button || held || !free(e)) return;
    const [x, y] = point(e), h = hit(x, y);
    if (!h) {
      if (bank(x, y) && stacks.reduce((n, s) => n + s.balls.length, 0) < MAX) { const s = make(clamp(x, 28 * S, W - 28 * S), -150 * S, [ball(Math.random() * 9)]); stacks.push(s); e.preventDefault(); }
      return;
    }
    e.preventDefault(); getSelection()?.removeAllRanges();
    let [s, i] = h; const again = tap && tap.s === s && e.timeStamp - tap.t < 380;
    if (again && s.balls.length > 1) return scatter(s);
    tap = { s, i, x, y, t: e.timeStamp, id: e.pointerId, moved: false };
  });
  function scatter(s) {
    const y = centres(s), n = s.balls.length; undress(s); tap = null;
    stacks = stacks.filter(q => q !== s);
    s.balls.forEach((q, i) => { const o = make(clamp(s.x + (i - (n - 1) / 2) * 62 * S, 30 * S, W - 30 * S), y[i], [q]); o.vx = (i - (n - 1) / 2) * 120; o.vy = -140; stacks.push(o); });
  }
  addEventListener('pointermove', e => {
    if (held && e.pointerId === tap?.id) { const [x, y] = point(e); held.tx = clamp(x - tap.dx, 20, W - 20); held.ty = clamp(y - tap.dy, 90 * S - UP + 40 * held.balls.length, top(x)); return; }
    if (tap?.id === e.pointerId && !tap.up) {
      const [x, y] = point(e); if (Math.hypot(x - tap.x, y - tap.y) < 5) return;
      const s = tap.s, c = centres(s); undress(s); let m = s;
      if (tap.i) { m = make(s.x, c[tap.i] + s.balls[tap.i].r, s.balls.splice(tap.i)); stacks.push(m); }
      tap.dx = tap.x - m.x; tap.dy = tap.y - m.y; m.tx = m.x; m.ty = m.y; held = m; main.style.cursor = 'grabbing'; return;
    }
    if (e.pointerType === 'mouse') { const [x, y] = point(e), k = free(e) ? hit(x, y) ? 'grab' : bank(x, y) ? 'copy' : '' : ''; if (main.style.cursor !== k) main.style.cursor = k; }
  });
  const drop = e => {
    if (!tap || e.pointerId !== tap.id) return;
    tap.up = true; if (!held) return;
    const s = held; held = null; tap = null; main.style.cursor = ''; s.vy = 0; s.vx = clamp((s.tx - s.x) * 6, -260, 260);
    const o = stacks.find(q => near(q, s, 1.250) && s.y < q.y - q.balls[0].r * .7 && s.y > head(q) - 70 * S);
    if (o) { s.x = o.x; s.vx = 0; s.y = Math.min(s.y, head(o) - 1); }
  };
  addEventListener('pointerup', drop); addEventListener('pointercancel', drop);
  // On touch screens a finger on a snowball moves it instead of scrolling the page.
  main.addEventListener('touchstart', e => { const t = e.touches[0]; if (e.touches.length === 1 && free(e) && hit(...point(t))) e.preventDefault(); }, { passive: false });

  /* Running */
  let last = 0;
  const tick = t => {
    requestAnimationFrame(tick); if (!visible() || document.hidden) return void (last = t);
    const dt = Math.min(.05, (t - last) / 1000); last = t; place(); if (!W) return;
    for (let i = 0; i < 3; i++) step(dt / 3); paint();
  };
  const sync = () => { back.hidden = !on; document.body.classList.toggle('snowy', on); btn.setAttribute('aria-pressed', on); btn.setAttribute('aria-label', on ? 'Stop the snow' : 'Let it snow'); };
  btn.hidden = false; btn.onclick = () => { on = !on; try { localStorage.setItem('ext-snow', on ? 'on' : 'off'); } catch {} sync(); };
  sync(); new ResizeObserver(fit).observe(main); fit(); requestAnimationFrame(tick);
  window.snowScene = () => ({ held: !!held, stacks: stacks.map(s => ({ n: s.balls.length, x: s.x, y: centres(s), dressed: s.dress >= 1 })) });
})();
