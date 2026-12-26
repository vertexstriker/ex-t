// Projects, library and ideas pages, the recent items on the start screen, dictation and the holiday snow.
const Views = (() => {
  const IDEAS = [
    ['Learn', 'bulb', ['Explain the quadratic formula with a worked example', 'Quiz me on world capitals, one question at a time', 'Explain how vaccines work to a ten-year-old']],
    ['Sports', 'ball', ['Who are the greatest World Cup goalscorers, and why?', 'Explain the offside rule with a simple example', 'Build me a four-week plan to run 5 km']],
    ['Code', 'code', ['Compare Python and JavaScript in a table', 'Write a Python script that renames files by date', 'Explain what an API is with an example']],
    ['Draw', 'edit', ['Draw a lighthouse at sunset', 'Design a simple logo for a coffee shop', 'Draw a labelled diagram of the water cycle']]
  ];
  let view = null, project = '', drawn = '';
  const ago = t => { const m = (Date.now() - t) / 6e4; return m < 1 ? 'now' : m < 60 ? `${m | 0}m ago` : m < 1440 ? `${m / 60 | 0}h ago` : m < 2880 ? 'yesterday' : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
  const shown = () => [...chats.values()].filter(c => !temps.has(c.id)).sort((a, b) => b.at - a.at);
  const items = () => shown().flatMap(c => (c.lib || []).map(x => ({ ...x, c: c.id }))).sort((a, b) => b.at - a.at);
  const projects = () => [...new Set(shown().map(c => c.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  function card(x) {
    const pic = el('span', { className: 'thumb' });
    if (x.k === 'doc') pic.innerHTML = icon('file');
    else {
      const img = el('img', { alt: '' });
      (x.k === 'image' ? content(x.c, { id: x.f }).then(v => v && 'data:image/jpeg;base64,' + v)
        : messages(x.c).then(l => { const s = Render.findDrawing(l.find(m => m.id === x.m)?.text || ''); return s && Render.svgImage(s).url; }))
        .then(u => { if (u) { img.src = u; pic.append(img); } else pic.innerHTML = icon('file'); }).catch(() => { pic.innerHTML = icon('file'); });
    }
    return el('button', { type: 'button', className: 'card', title: x.name, onclick: () => openChat(x.c) }, pic, el('span', { className: 'cn' }, el('span', { textContent: x.name }), el('small', { textContent: ago(x.at) })));
  }
  function home() {
    const list = items().slice(0, 3), key = JSON.stringify(list.map(x => [x.m, x.f]));
    $('starters').hidden = !!list.length; $('recent').hidden = !list.length;
    if (key !== drawn) { drawn = key; $('cards').replaceChildren(...list.map(card)); }
  }
  const head = (title, ...more) => el('div', { className: 'ph' }, el('h2', { textContent: title }), ...more);
  const chatRow = c => { const b = el('button', { type: 'button', className: 'line', onclick: () => openChat(c.id) }, el('span', { textContent: c.title }), el('small', { textContent: ago(c.at) })); return b; };
  const empty = t => el('p', { className: 'none', textContent: t });
  function startIn(p) { openChat(null); setProject(p); }
  async function newProject() { const v = await ask({ title: 'New project', text: 'Name it, then send a message to start its first chat.', value: '', yes: 'Create' }); if (v) startIn(v.slice(0, 60)); return v; }

  function draw() {
    if (!view) return;
    const page = $('page'), top = page.scrollTop, out = [];
    if (view === 'library') {
      const list = items();
      out.push(head('Your library'), list.length ? el('div', { className: 'grid' }, ...list.slice(0, 60).map(card)) : empty('Files you attach and drawings ex-t makes will be collected here.'));
    } else if (view === 'explore') {
      out.push(head('Explore'));
      for (const [name, ic, list] of IDEAS) out.push(el('h3', { textContent: name }), ...list.map(t => { const b = el('button', { type: 'button', className: 'line', icon: ic, onclick: () => { openChat(null); fill(t); } }); b.append(el('span', { textContent: t })); return b; }));
    } else if (project && projects().includes(project)) {
      const p = project, mine = shown().filter(c => c.folder === p);
      const go = (label, fn) => el('button', { type: 'button', className: 'pill', textContent: label, onclick: fn });
      out.push(go('All projects', () => open('projects')), head(p, go('New chat', () => startIn(p)),
        go('Rename', async () => { const v = await ask({ title: 'Rename project', value: p, yes: 'Rename' }); if (v) { project = v.slice(0, 60); mine.forEach(c => patch(c.id, { folder: project })); draw(); } }),
        go('Remove', async () => { if (await ask({ title: `Remove “${p}”?`, text: 'Its chats are kept and stay in Recents.', yes: 'Remove', bad: true }) !== null) { mine.forEach(c => patch(c.id, { folder: '' })); open('projects'); } })), ...mine.map(chatRow));
    } else {
      const list = projects();
      out.push(head('Projects', el('button', { type: 'button', className: 'pill', textContent: 'New project', onclick: newProject })),
        ...(list.length ? list.map(p => { const n = shown().filter(c => c.folder === p).length, b = el('button', { type: 'button', className: 'line', icon: 'box', onclick: () => { project = p; draw(); } }); b.append(el('span', { textContent: p }), el('small', { textContent: n === 1 ? '1 chat' : `${n} chats` })); return b; }) : [empty('Projects keep related chats together. Create one to begin.')]));
    }
    page.replaceChildren(el('div', { className: 'pw' }, ...out)); page.scrollTop = top;
  }
  function mark() { for (const [id, v] of [['newChat', null], ['navProjects', 'projects'], ['navLibrary', 'library'], ['navExplore', 'explore']]) $(id).classList.toggle('on', !current && view === v); }
  function open(v) { openChat(null); view = v; project = ''; document.querySelector('main').classList.add('paged'); $('page').hidden = false; draw(); mark(); drawer(false); }
  function close() { view = null; document.querySelector('main').classList.remove('paged'); $('page').hidden = true; }
  function refresh() { home(); if (view === 'projects') draw(); mark(); }
  $('navProjects').onclick = () => open('projects'); $('navLibrary').onclick = $('viewAll').onclick = () => open('library'); $('navExplore').onclick = () => open('explore');
  $('starters').append(...IDEAS.map(([label, ic, list]) => { const b = el('button', { type: 'button', icon: ic, title: list[0], onclick: () => fill(list[0]) }); b.append(label); return b; }));
  const fill = t => { $('box').value = t; grow(); drawChips(); $('box').focus(); };
  return { open, close, refresh, projects, newProject };
})();

/* Dictation */
(async () => {
  const d = await window.ext?.use?.('dictation').catch(() => null);
  if (!d) return;
  const b = $('mic'), box = $('box');
  let base = '', state = 'idle';
  b.hidden = false;
  const show = t => { box.value = t; grow(); drawChips(); };
  d.onPartial(({ text }) => show(base + (text && base && !/\s$/.test(base) && !/^\s/.test(text) ? ' ' : '') + text));
  d.onFinal(({ text }) => { base = base ? base + (/\s$/.test(base) || /^\s/.test(text) ? '' : ' ') + text : text.trimStart(); show(base); });
  d.onState(e => {
    state = e.state; const on = state !== 'idle';
    b.classList.toggle('rec', on); b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', on ? 'Stop dictation' : 'Dictate a message');
    if (['not_granted', 'unavailable', 'upstream_error'].includes(e.reason)) toast(e.reason === 'not_granted' ? 'Microphone access is off, so dictation can’t start.' : 'Dictation isn’t working right now. You can type instead.');
  });
  b.onclick = () => { if (state !== 'idle') return void d.stop().catch(() => {}); base = box.value; d.start().catch(() => {}); };
  $('form').addEventListener('submit', () => { if (state !== 'idle') d.stop().catch(() => {}); base = ''; }, true);
})();

/* Snow, 15 December to 2 January */
const festive = (d => (d.getMonth() === 11 && d.getDate() >= 15) || (d.getMonth() === 0 && d.getDate() <= 2))(new Date());
if (festive) {
  const c = $('snow'), g = c.getContext('2d'), still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  let on = true, flakes = [], last = 0;
  try { on = localStorage.getItem('ext-snow') !== 'off'; } catch {}
  const main = document.querySelector('main');
  const size = () => { const k = devicePixelRatio || 1; c.width = main.clientWidth * k; c.height = main.clientHeight * k; g.setTransform(k, 0, 0, k, 0, 0); flakes = Array.from({ length: Math.min(130, main.clientWidth * main.clientHeight / 7000 | 0) }, () => ({ x: Math.random() * main.clientWidth, y: Math.random() * main.clientHeight, r: 1 + Math.random() * 1.4, v: 8 + Math.random() * 16, p: Math.random() * 7 })); paint(0); };
  function paint(dt) {
    const w = main.clientWidth, h = main.clientHeight;
    g.clearRect(0, 0, w, h); g.fillStyle = document.documentElement.dataset.look === 'dark' ? '#6d86a3' : '#a9c6e8';
    for (const f of flakes) { f.y += f.v * dt; f.p += dt; f.x += Math.sin(f.p) * 6 * dt; if (f.y > h) { f.y = -4; f.x = Math.random() * w; } g.beginPath(); g.arc(f.x, f.y, f.r, 0, 7); g.fill(); }
  }
  const visible = () => on && main.classList.contains('home') && !main.classList.contains('paged');
  const tick = t => { if (visible() && !document.hidden) { if (t - last > 33) { paint(Math.min(.1, (t - last) / 1000)); last = t; } } requestAnimationFrame(tick); };
  const sync = () => { c.hidden = !on; $('snowBtn').setAttribute('aria-pressed', on); $('snowBtn').setAttribute('aria-label', on ? 'Stop the snow' : 'Let it snow'); };
  $('snowBtn').hidden = false;
  $('snowBtn').onclick = () => { on = !on; try { localStorage.setItem('ext-snow', on ? 'on' : 'off'); } catch {} sync(); if (on) paint(0); };
  sync(); const fit = new ResizeObserver(size); fit.observe(main);
  if (!still) requestAnimationFrame(tick);
}
