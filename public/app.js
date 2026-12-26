const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const plain = o => JSON.parse(JSON.stringify(o));

const App = { canSave: false, save: null };
let toastTimer;
function toast(t) { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 5200); }


/* ---------- Storage: private to each signed-in person, with memory as the fallback ---------- */
const chats = new Map(), cache = new Map(), blobs = new Map(), gone = new Set(), unsaved = new Set(), queues = new Map();
const temps = new Set(); // chats that are never saved
let person = '', base = null, db = null, storeState = 'loading';
const ready = (async () => {
  const c = window.ext;
  if (!c?.use) return void (storeState = 'none');
  const [d, u] = await Promise.all([c.use('db').catch(() => null), c.use('user').catch(() => null)]);
  const id = u && await u.id();
  person = u?.name ? await u.name() : '';
  if (d && id) { db = d; base = 'data/users/' + id; } else storeState = 'none';
})();
const col = path => db.collection(path ? `${base}/${path}` : base);
const pause = ms => new Promise(r => setTimeout(r, ms));
async function twice(fn) { try { return await fn(); } catch (e) { if (e?.code !== 'unavailable') throw e; await pause(600 + Math.random() * 800); return fn(); } }
// One write at a time per document.
function write(path, data) {
  if (temps.has(path.split('/')[0])) return Promise.resolve();
  const job = (queues.get(path) || ready).catch(() => {}).then(async () => {
    if (!db) return;
    const ref = db.doc(`${base}/${path}`);
    await twice(() => data ? ref.set(plain(data)) : ref.delete());
  });
  queues.set(path, job);
  return job.catch(e => {
    if (e?.code === 'deleted') throw e; // removed in another tab or on another device
    toast(e?.code === 'quota_exceeded' ? 'Storage is full, so this was not saved. Delete some old chats to make room.' : "This couldn't be saved. It will be lost when you close the page.");
    throw e;
  });
}
const saveChat = c => { unsaved.add(c.id); const { id, ...data } = c; write(id, data).then(() => unsaved.delete(id), e => { if (e?.code === 'deleted') { unsaved.delete(id); chats.delete(id); drawList(); } }); drawList(); };
const saveMsg = (cid, m) => { const { id, ...data } = m; write(`${cid}/msgs/${id}`, data).catch(() => {}); };

ready.then(() => {
  if (!db) { note("Chats aren't being saved in this view. Open ex-t while signed in to keep your history."); return drawList(); }
  const slow = setTimeout(() => note("Your saved chats can't be reached yet. Still trying."), 10000);
  col('').limit(1000).onSnapshot(s => {
    if (!s.metadata.fromCache) { clearTimeout(slow); note(''); storeState = 'ok'; }
    const seen = new Set();
    for (const d of s.docs) if (!gone.has(d.id)) { seen.add(d.id); if (!unsaved.has(d.id)) chats.set(d.id, { ...plain(d.data()), id: d.id }); }
    if (!s.metadata.fromCache) for (const id of chats.keys()) if (!seen.has(id) && !unsaved.has(id) && !temps.has(id)) { chats.delete(id); cache.delete(id); if (id === current && !live.has(id)) openChat(null); }
    drawList(); drawHead();
  }, () => { clearTimeout(slow); storeState = 'none'; note('The connection to your saved chats was lost. Reload to reconnect.'); drawList(); });
});
const note = t => $('storeNote').textContent = t;

async function messages(cid) {
  if (cache.has(cid)) return cache.get(cid);
  await ready;
  const s = await twice(() => col(`${cid}/msgs`).limit(1000).get());
  if (cache.has(cid)) return cache.get(cid);
  const list = s.docs.map(d => ({ ...plain(d.data()), id: d.id })).sort((a, b) => a.n - b.n);
  cache.set(cid, list);
  return list;
}
async function content(cid, f) {
  if (blobs.has(f.id)) return blobs.get(f.id);
  await ready;
  if (!db) return null;
  const s = await twice(() => db.doc(`${base}/${cid}/files/${f.id}`).get());
  const v = s.exists ? s.data().v : null;
  if (v) blobs.set(f.id, v);
  return v;
}

/* ---------- State ---------- */
let current = null, pending = [], reading = 0, editing = null, sample = null, limits = null, aiState = 'loading', opening = 0;
const live = new Map(), failed = new Map(); // by chat id
let web = true, deep = false;

(async () => {
  sample = window.ext?.use ? await window.ext.use('sample').catch(() => null) : null;
  aiState = sample ? 'ok' : 'none';
  limits = sample ? await sample.limits().catch(() => null) : null;
  $('web').hidden = !limits?.webSearch;
  syncSend();
})();
(async () => {
  const d = await window.ext?.use?.('downloads').catch(() => null);
  if (!d) return;
  App.canSave = true;
  App.save = async (filename, data) => { try { await d.save({ filename, data }); } catch (e) { if (e?.code !== 'declined') toast("That file couldn't be saved here."); } };
  if (current && !live.has(current)) drawLog();
})();

/* ---------- Sidebar ---------- */
let recentsOpen = true;
function drawList() {
  const q = $('search').value.trim().toLowerCase(), nav = $('list');
  let rows = [...chats.values()].filter(c => !temps.has(c.id)).sort((a, b) => b.at - a.at);
  if (q) rows = rows.filter(c => q.split(/\s+/).every(w => `${c.title} ${c.folder || ''} ${c.idx || ''}`.toLowerCase().includes(w)));
  const row = c => {
    const open = el('button', { className: 'open', textContent: c.title, title: c.title, onclick: () => { openChat(c.id); drawer(false); } });
    if (c.id === current) open.setAttribute('aria-current', 'page');
    const more = el('button', { className: 'ic', label: `Options for ${c.title}`, icon: 'dots' });
    more.onclick = () => menuFor(c.id, more);
    return el('div', { className: 'chat' + (c.id === current ? ' on' : '') }, open, more);
  };
  const out = [], group = (name, list) => list.length && out.push(el('h3', { textContent: name }), ...list.map(row));
  if (q) group(`${rows.length} ${rows.length === 1 ? 'match' : 'matches'}`, rows);
  else {
    group('Pinned', rows.filter(c => c.pin));
    const rest = rows.filter(c => !c.pin);
    if (rest.length) {
      const s = el('summary', { textContent: 'Recents' }); s.insertAdjacentHTML('beforeend', icon('chev'));
      const d = el('details', { open: recentsOpen }, s, ...rest.map(row));
      d.ontoggle = () => recentsOpen = d.open;
      out.push(d);
    }
  }
  if (!rows.length) out.push(el('p', { className: 'none', textContent: q ? 'No chats match that search.' : storeState === 'loading' ? 'Loading your chats…' : 'Your chats will be listed here.' }));
  const top = nav.scrollTop;
  nav.replaceChildren(...out); nav.scrollTop = top;
  if (typeof Views !== 'undefined') Views.refresh();
}
function drawHead() { $('title').textContent = chats.get(current)?.title || 'New chat'; $('chatMenu').hidden = !current || temps.has(current); drawProj(); }
const drawer = on => document.body.classList.toggle('drawer', on);

let menuFrom = null;
function closeMenu(back) { if ($('menu').hidden) return; $('menu').hidden = true; if (back) menuFrom?.focus(); }
function item(ic, label, fn, bad, on) {
  const b = el('button', { icon: ic, className: bad ? 'bad' : '', onclick: () => { closeMenu(); fn(); } });
  b.append(el('span', { textContent: label }));
  if (on !== undefined) { b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', on); if (on) b.insertAdjacentHTML('beforeend', icon('check')); } else b.setAttribute('role', 'menuitem');
  return b;
}
function popup(at, items) {
  if (!$('menu').hidden && menuFrom === at) return closeMenu(true);
  menuFrom = at;
  const m = $('menu'), r = at.getBoundingClientRect();
  m.replaceChildren(...items); m.hidden = false;
  const below = r.bottom + 4 + m.offsetHeight < innerHeight - 8;
  m.style.left = Math.max(8, Math.min(at.id === 'acct' || at.id === 'chatMenu' ? r.left : r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, below ? r.bottom + 4 : r.top - m.offsetHeight - 4) + 'px';
  (m.querySelector('[aria-checked=true]') || m.querySelector('button')).focus();
}
function menuFor(id, at) {
  const c = chats.get(id); if (!c) return;
  popup(at, [
    item('edit', 'Rename', async () => { const v = await ask({ title: 'Rename chat', value: c.title, yes: 'Rename' }); if (v) patch(id, { title: v.slice(0, 120), named: true, renamed: true }); }),
    item('pin', c.pin ? 'Unpin' : 'Pin', () => patch(id, { pin: !c.pin })),
    item('box', c.folder ? 'Change project' : 'Add to project', async () => {
      const v = await ask({ title: 'Add to project', text: 'Type a new name or pick an existing project. Leave it empty for no project.', value: c.folder || '', yes: 'Save', folders: true });
      if (v !== null) patch(id, { folder: v.slice(0, 60) });
    }),
    ...(App.canSave ? [item('save', 'Save as Markdown', () => exportChat(id))] : []),
    item('bin', 'Delete', async () => { if (await ask({ title: `Delete “${c.title}”?`, text: 'Its messages and attachments will be removed for good.', yes: 'Delete', bad: true }) !== null) removeChat(id); }, true)]);
}
const patch = (id, p) => { const c = chats.get(id); if (c) { Object.assign(c, p); saveChat(c); drawHead(); } };

function ask({ title, text = '', value, yes, bad, folders }) {
  const d = $('dlg'), input = $('dlgIn');
  d.querySelector('h2').textContent = title;
  d.querySelector('p').textContent = text; d.querySelector('p').hidden = !text;
  input.hidden = value === undefined; input.value = value ?? ''; input.setAttribute('aria-label', title);
  $('folders').replaceChildren(...(folders ? [...new Set([...chats.values()].map(c => c.folder).filter(Boolean))].map(f => el('option', { value: f })) : []));
  $('dlgYes').textContent = yes; $('dlgYes').className = bad ? 'bad' : '';
  d.returnValue = ''; d.showModal();
  if (value !== undefined) input.select(); else $('dlgNo').focus();
  return new Promise(ok => d.onclose = () => ok(d.returnValue === 'yes' ? input.value.trim() : null));
}
$('dlg').firstElementChild.onsubmit = e => { e.preventDefault(); $('dlg').close('yes'); };
$('dlgNo').onclick = () => $('dlg').close('');

async function removeChat(id) {
  live.get(id)?.ctl.abort(); live.delete(id);
  gone.add(id); chats.delete(id); cache.delete(id); failed.delete(id);
  if (current === id) openChat(null);
  drawList();
  await ready; if (!db) return;
  try {
    await write(id, null); // the chat itself goes first, so it can never come back half-deleted
  } catch { gone.delete(id); toast("That chat couldn't be fully deleted. Try again."); }
}
async function exportChat(id) {
  try {
    const list = await messages(id), c = chats.get(id);
    const body = list.map(m => `## ${m.role === 'user' ? 'You' : 'ex-t'}\n\n${(m.files || []).map(f => `*Attached: ${f.name}*\n\n`).join('')}${m.text}`).join('\n\n');
    App.save(c.title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 60) + '.md', `# ${c.title}\n\n${body}\n`);
  } catch { toast("That chat couldn't be loaded. Try again."); }
}

/* ---------- Conversation ---------- */
function home(on) { $('hello').hidden = !on; document.querySelector('main').classList.toggle('home', on); $('box').placeholder = on ? 'How can I help you today?' : 'Reply to ex-t'; }
async function openChat(id) {
  const turn = ++opening;
  Views.close();
  if (temps.has(current) && current !== id) { live.get(current)?.ctl.abort(); live.delete(current); chats.delete(current); cache.delete(current); }
  setTemp(false); project = '';
  current = id; editing = null; $('editing').hidden = true;
  home(!id); $('log').replaceChildren(); $('down').hidden = true;
  drawHead(); drawList(); syncSend();
  if (!id) { setWeb(true); if (matchMedia('(hover:hover)').matches) $('box').focus(); return; }
  if (!cache.has(id)) $('log').append(el('p', { className: 'note', textContent: 'Opening chat…' }));
  try {
    const list = await messages(id);
    if (turn !== opening) return;
    setWeb(!list.some(m => m.files?.length));
    drawLog(); toEnd(true);
  } catch {
    if (turn !== opening) return;
    const again = el('button', { textContent: 'Try again', onclick: () => openChat(id) });
    $('log').replaceChildren(el('div', { className: 'err' }, el('span', { textContent: "This chat couldn't be loaded." }), again));
  }
}
const btn = (ic, label, fn) => { const b = el('button', { className: 'ic', type: 'button', icon: ic, label }); b.onclick = () => fn(b); return b; };

function drawMsg(m, last) {
  const busy = live.has(current);
  if (m.role === 'user') {
    const w = el('div', { className: 'msg me' });
    if (m.files?.length) {
      const cid = current;
      w.append(el('div', { className: 'att' }, ...m.files.map(f => {
        if (f.kind !== 'image') return el('div', { className: 'doc', icon: 'file' }, el('span', { textContent: f.name, title: f.name }));
        const i = el('img', { alt: f.name });
        content(cid, f).then(v => v && (i.src = 'data:image/jpeg;base64,' + v)).catch(() => {});
        return i;
      })));
    }
    if (m.text) w.append(el('div', { className: 'txt', textContent: m.text }));
    if (!busy) w.append(el('div', { className: 'acts' }, m.text ? btn('copy', 'Copy message', b => Render.copy(b, m.text)) : null, btn('edit', 'Edit message', () => startEdit(m))));
    return w;
  }
  const body = el('div', { className: 'md' }), w = el('div', { className: 'msg' }, body);
  Render.into(body, m.text, true);
  if (m.src?.length) w.append(el('div', { className: 'src' }, ...m.src.filter(s => /^https?:\/\//i.test(s.url)).map(s => {
    let host = s.url; try { host = new URL(s.url).hostname.replace(/^www\./, ''); } catch {}
    return el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', textContent: s.title || host, title: `${s.title || ''} ${host}`.trim() });
  })));
  if (m.cut) w.append(el('p', { className: 'note', textContent: m.cut }));
  if (!busy) w.append(el('div', { className: 'acts' }, btn('copy', 'Copy reply', b => Render.copy(b, m.text)), last ? btn('redo', 'Write a new reply', regenerate) : null));
  return w;
}
function drawLog() {
  const id = current, list = cache.get(id), log = $('log');
  if (!id || !list) return;
  log.replaceChildren(...list.map((m, i) => drawMsg(m, i === list.length - 1)));
  const l = live.get(id), f = failed.get(id);
  if (l) { l.node = el('div', { className: 'msg' }); log.append(l.node); drawLive(id); }
  else if (f) log.append(el('div', { className: 'err' }, el('span', { textContent: f.text }), f.retry ? el('button', { textContent: 'Try again', onclick: () => reply(id) }) : null));
  else if (list.at(-1)?.role === 'user') log.append(el('button', { className: 'retry', textContent: 'Get a reply', onclick: () => reply(id) }));
}
function drawLive(id) {
  const l = live.get(id);
  if (!l || id !== current || !l.node) return;
  if (!l.text) return void (l.node.firstChild || l.node.append(el('div', { className: 'wait' }, el('i'), el('span', { textContent: l.web ? 'Thinking, and searching the web if needed…' : 'Thinking…' }))));
  if (!l.body) { l.body = el('div', { className: 'md' }); }
  if (l.body.parentNode !== l.node) l.node.replaceChildren(l.body);
  const stick = nearEnd();
  Render.into(l.body, l.text, false);
  if (stick) toEnd();
}
const box = $('scroll');
const nearEnd = () => box.scrollHeight - box.scrollTop - box.clientHeight < 120;
function toEnd() { box.scrollTop = box.scrollHeight; }
box.onscroll = () => $('down').hidden = !current || nearEnd();
$('down').onclick = toEnd;

/* ---------- Asking the model ---------- */
const BUDGET = 235000; // bytes; the service accepts 262144 including the standing instructions
async function buildPrompt(cid, list) {
  const maxImg = limits?.images?.maxCount || 0;
  let room = BUDGET, dropped = 0, missing = 0, full = false;
  const turns = [], images = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    let text = m.text || (m.role === 'user' ? 'Please look at what I attached.' : '…');
    if (full || Files.bytes(text) > room) { full = true; dropped++; continue; }
    room -= Files.bytes(text);
    const parts = [];
    for (const f of m.files || []) {
      const v = await content(cid, f);
      if (f.kind === 'image') {
        const fits = v && images.length < maxImg;
        if (fits) images.push({ name: f.name, blob: Files.blob(v), now: i === list.length - 1 });
        parts.push(`[Image: ${f.name}${fits ? '' : ' (not visible to you now)'}]`);
      } else {
        const t = v && `<file name="${f.name.replace(/["<>]/g, '')}"${f.warn ? ' note="only the first part of a longer file"' : ''}>\n${v}\n</file>`;
        if (t && Files.bytes(t) < room) { room -= Files.bytes(t); parts.push(t); }
        else { missing++; parts.push(`[File: ${f.name}. Its text did not fit; ask for it to be attached again in a new chat if you need it]`); }
      }
    }
    turns.unshift({ role: m.role, content: [...parts, text].join('\n\n') });
  }
  while (turns[0]?.role === 'assistant') turns.shift();
  if (!turns.length) throw { code: 'prompt_too_large' };
  if (images.length) turns.at(-1).content += `\n\n[The images supplied, in order: ${images.map((x, i) => `${i + 1}. ${x.name}${x.now ? '' : ' (attached earlier in the chat)'}`).join('; ')}]`;
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  turns.unshift({ role: 'user', content: `(Today is ${today}.${dropped ? ' The earliest messages of this chat no longer fit and are not shown to you.' : ''})` });
  const warn = [dropped && 'This chat is very long, so its earliest messages were left out.', missing && 'Some attached text was too long to include.'].filter(Boolean).join(' ');
  return { turns, images: images.map(x => x.blob), warn };
}
const PROBLEM = {
  not_granted: ['Sign in to chat.', false],
  sampling_disabled: ["AI replies aren't available for this account or organization.", false],
  session_expired: ['Your session ended. Sign in again, then retry.', true],
  prompt_too_large: ['That message is too long. Shorten it or attach less, then send it again.', false],
  not_ready: ["ex-t can't reply yet because its setup isn't finished. Your message is saved, so you can retry later.", true],
  refused: ["The AI declined to answer this one. Edit your message and try a different question.", false],
  empty_completion: ['No reply came back. Try rephrasing your message.', true],
  image_rejected: ["One of the images couldn't be read. Edit your message and attach a different one.", false],
  images_unavailable: ["Images can't be sent in this view.", false],
  web_search_unavailable: ["Web search isn't available right now. Turn off Search and try again.", true]
};
function problem(e) {
  if (e?.code === 'rate_limited') return { text: e.reason === 'busy_day' ? "ex-t has reached its limit for today. It resets at midnight UTC." : e.reason === 'usage_limit' ? "You've reached today's message limit. It resets at midnight UTC." : 'Too many messages at once. Wait a moment, then try again.', retry: true };
  const [text, retry] = PROBLEM[e?.code] || ['The reply was interrupted by a connection problem.', true];
  return { text, retry };
}

async function reply(cid) {
  if (live.has(cid)) return;
  if (!sample) return toast(aiState === 'loading' ? 'Still connecting. Try again in a moment.' : 'Sign in to chat.');
  const list = cache.get(cid), l = { ctl: new AbortController(), text: '', web: web && !!limits?.webSearch };
  live.set(cid, l); failed.delete(cid);
  if (cid === current) { drawLog(); toEnd(); }
  syncSend();
  const opts = { cache: false, signal: l.ctl.signal, onText: ({ text }) => {
    l.text = text;
    if (!l.due) { l.due = true; setTimeout(() => { l.due = false; if (live.get(cid) === l) drawLive(cid); }, 80); }
  } };
  if (deep) opts.modelTier = 'complex';
  if (l.web) opts.webSearch = true;
  let done = null, warn = '';
  try {
    const p = await buildPrompt(cid, list);
    warn = p.warn;
    if (p.images.length) opts.images = p.images;
    const r = await sample(p.turns, opts);
    done = { text: r.text, src: (r.sources || []).slice(0, 8).map(s => ({ url: s.url, title: s.title })), cut: [r.truncated && 'This reply reached its length limit. Ask ex-t to continue.', warn].filter(Boolean).join(' ') };
  } catch (e) {
    if (e?.text && e.code !== 'refused') done = { text: e.text, src: [], cut: e.code === 'cancelled' ? 'You stopped this reply.' : problem(e).text };
    else if (e?.code !== 'cancelled') { failed.set(cid, problem(e)); if (!e?.code) console.error(e); }
  }
  if (live.get(cid) !== l) return; // chat was deleted
  live.delete(cid);
  const stick = nearEnd();
  if (done) {
    const m = { id: uid(), role: 'assistant', n: (list.at(-1)?.n || 0) + 1, ...done };
    list.push(m); saveMsg(cid, m);
    if (Render.findDrawing(done.text)) addLib(cid, [{ m: m.id, k: 'drawing', name: (list.at(-2)?.text || 'Drawing').replace(/\s+/g, ' ').slice(0, 60), at: Date.now() }]);
    touch(cid, done.text.slice(0, 200));
  }
  if (cid === current) { drawLog(); if (stick) toEnd(); }
  syncSend();
  if (done && !chats.get(cid)?.named) nameChat(cid, list);
}
function touch(cid, words) { const c = chats.get(cid); if (!c) return; c.at = Date.now(); c.idx = `${c.idx || ''} ${words}`.slice(-6000); saveChat(c); }
async function nameChat(cid, list) {
  const c = chats.get(cid); if (!c) return;
  const brief = list.slice(0, 2).map(m => `${m.role}: ${(m.files || []).map(f => f.name).join(', ')} ${m.text.slice(0, 700)}`).join('\n');
  c.named = true;
  try {
    const { text } = await sample(`Write a title of two to five words, in sentence case and in the conversation's language, for the chat below. Reply with only the title, without quotes or a full stop.\n\n<chat>\n${brief}\n</chat>`, { modelTier: 'quick', cache: false });
    const t = text.trim().split('\n')[0].replace(/^["'“#*\s]+|["'”.*\s]+$/g, '').slice(0, 80);
    if (t && chats.has(cid) && !chats.get(cid).renamed) patch(cid, { title: t, named: true });
  } catch { if (chats.has(cid)) patch(cid, { named: true }); }
}

/* Where a new chat goes: a project, or nowhere for a temporary chat */
let project = '', tempOn = false;
function setProject(p) { project = p; if (current) patch(current, { folder: p }); drawProj(); }
function drawProj() {
  const p = current ? chats.get(current)?.folder : project;
  $('proj').replaceChildren(el('span', { textContent: p || 'Project' })); $('proj').insertAdjacentHTML('beforeend', icon('chev'));
  $('proj').hidden = tempOn || temps.has(current);
}
$('proj').onclick = () => {
  const now = (current ? chats.get(current)?.folder : project) || '';
  popup($('proj'), [item('x', 'No project', () => setProject(''), false, !now), ...[...new Set([...Views.projects(), ...(now ? [now] : [])])].map(p => item('box', p, () => setProject(p), false, p === now)),
    el('hr'), item('plus', 'New project', async () => { const v = await ask({ title: 'New project', value: '', yes: 'Create' }); if (v) setProject(v.slice(0, 60)); })]);
};
function setTemp(on) {
  tempOn = on; $('ghost').setAttribute('aria-pressed', on); $('ghost').setAttribute('aria-label', on ? 'Turn off temporary chat' : 'Start a temporary chat');
  document.querySelector('main').classList.toggle('temp', on); drawProj(); greet();
}
$('ghost').onclick = () => { const on = !(tempOn || temps.has(current)); openChat(null); setTemp(on); if (on) toast("This chat won't be saved. It disappears when you leave it."); };
function addLib(cid, list) { const c = chats.get(cid); if (c && list.length) c.lib = [...(c.lib || []), ...list].slice(-40); }
function dropLib(cid, mids) { const c = chats.get(cid); if (c?.lib) c.lib = c.lib.filter(x => !mids.includes(x.m)); }

async function submit(textArg) {
  const text = (textArg ?? $('box').value).trim();
  if (reading || (!text && !pending.length) || (current && live.has(current))) return;
  if (current && !cache.has(current)) return;
  if (!sample) return toast(aiState === 'loading' ? 'Still connecting. Try again in a moment.' : 'Sign in to chat.');
  if (Files.bytes(text) > 200000) return toast('That message is too long. Attach the text as a file instead.');
  let cid = current;
  if (!cid) {
    cid = uid(); opening++; Views.close(); if (tempOn) temps.add(cid);
    chats.set(cid, { id: cid, title: (text || pending[0].name).replace(/\s+/g, ' ').slice(0, 48), at: Date.now(), pin: false, folder: project, idx: '', named: false });
    cache.set(cid, []); current = cid; home(false);
  }
  const list = cache.get(cid);
  if (editing) { truncate(cid, editing); editing = null; $('editing').hidden = true; }
  const files = pending.map(f => {
    const { data, text: t, url, saved, ...meta } = f;
    if (!saved) { blobs.set(f.id, data || t); write(`${cid}/files/${f.id}`, { v: data || t }).catch(() => {}); }
    return meta;
  });
  const m = { id: uid(), role: 'user', n: (list.at(-1)?.n || 0) + 1, text, files };
  list.push(m); saveMsg(cid, m);
  addLib(cid, files.map(f => ({ m: m.id, f: f.id, k: f.kind, name: f.name.slice(0, 80), at: Date.now() })));
  touch(cid, `${text.slice(0, 1500)} ${files.map(f => f.name).join(' ')}`);
  pending = []; if (textArg === undefined) $('box').value = '';
  grow(); drawChips(); drawHead();
  reply(cid);
}
function truncate(cid, mid) {
  const list = cache.get(cid), at = list.findIndex(m => m.id === mid);
  if (at < 0) return;
  const keep = new Set(pending.map(f => f.id));
  dropLib(cid, list.slice(at).map(m => m.id));
  for (const m of list.splice(at)) {
    write(`${cid}/msgs/${m.id}`, null).catch(() => {});
    for (const f of m.files || []) if (!keep.has(f.id)) write(`${cid}/files/${f.id}`, null).catch(() => {});
  }
}
function regenerate() {
  const list = cache.get(current);
  if (live.has(current) || list?.at(-1)?.role !== 'assistant') return;
  const old = list.pop(); dropLib(current, [old.id]); write(`${current}/msgs/${old.id}`, null).catch(() => {});
  reply(current);
}
function startEdit(m) {
  editing = m.id; $('editing').hidden = false; $('box').value = m.text;
  pending = (m.files || []).map(f => ({ ...f, saved: true }));
  const cid = current;
  for (const f of pending) if (f.kind === 'image') content(cid, f).then(v => { if (v) { f.url = 'data:image/jpeg;base64,' + v; drawChips(); } }).catch(() => {});
  failed.delete(current); grow(); drawChips(); $('box').focus();
}
$('cancelEdit').onclick = () => { editing = null; $('editing').hidden = true; $('box').value = ''; pending = []; grow(); drawChips(); };

/* ---------- Composer ---------- */
function syncSend() {
  const busy = current && live.has(current), b = $('send');
  b.innerHTML = icon(busy ? 'stop' : 'up'); b.setAttribute('aria-label', busy ? 'Stop reply' : 'Send message');
  b.type = busy ? 'button' : 'submit';
  b.hidden = !busy && !$('box').value.trim() && !pending.length && !reading;
  b.disabled = !busy && (!!reading || (!$('box').value.trim() && !pending.length));
}
function grow() { const b = $('box'); b.style.height = 'auto'; b.style.height = b.scrollHeight + 'px'; syncSend(); }
function setWeb(on) { web = on; $('web').replaceChildren(el('span', { textContent: on ? 'Search auto' : 'Search off' })); }
const QUICK = {
  image: ['Describe this image', 'Read the text in this image', 'Redraw this as a simple illustration'],
  doc: ['Summarise this', 'List the key facts and figures', 'What questions should I ask about this?']
};
function drawChips() {
  $('chips').replaceChildren(...pending.map(f => {
    const pic = f.kind === 'image' ? el('img', { alt: '', src: f.url || '' }) : el('i', { icon: 'file' });
    const label = el('span', { textContent: f.name, title: f.name });
    if (f.warn) { label.append(el('small', { textContent: f.warn })); label.style.whiteSpace = 'normal'; }
    return el('div', { className: 'chip' }, pic, label, btn('x', `Remove ${f.name}`, () => { pending = pending.filter(p => p !== f); drawChips(); }));
  }), ...(reading ? [el('div', { className: 'chip', textContent: 'Reading file… ' })] : []));
  const show = pending.length && !$('box').value.trim() && !editing;
  $('quick').replaceChildren(...(show ? QUICK[pending[0].kind].map(t => el('button', { type: 'button', textContent: t, onclick: () => submit(t) })) : []));
  syncSend();
}
async function addFiles(files) {
  for (const file of files) {
    reading++; drawChips();
    try {
      const got = await Files.read(file);
      const room = (limits?.images?.maxCount ?? 4) - pending.filter(p => p.kind === 'image').length;
      const imgs = got.filter(g => g.kind === 'image');
      if (imgs.length && limits && !limits.images) throw new Error("Images can't be sent in this view.");
      if (imgs.length > room) toast('That is more images than one message can carry. The extra ones were left out.');
      const take = [...got.filter(g => g.kind === 'doc'), ...imgs.slice(0, Math.max(0, room))];
      const size = [...pending, ...take].reduce((n, f) => n + (f.text ? Files.bytes(f.text) : 0), 0);
      if (size > 215000) throw new Error(`There isn't room for ${file.name} with the other files. Send it in a separate message.`);
      for (const f of take) pending.push({ ...f, id: uid(), ...(f.data ? { url: 'data:image/jpeg;base64,' + f.data } : {}) });
      if (take.length && web) { setWeb(false); }
    } catch (e) { toast(e.message || `${file.name} couldn't be read.`); }
    reading--; drawChips();
  }
  $('box').focus();
}
$('form').onsubmit = e => { e.preventDefault(); submit(); };
$('send').onclick = e => { if (current && live.has(current)) { e.preventDefault(); live.get(current).ctl.abort(); } };
$('box').oninput = () => { grow(); drawChips(); };
$('box').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover:hover)').matches) { e.preventDefault(); submit(); } };
$('box').onpaste = e => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); addFiles(f); } };
$('attach').onclick = () => $('file').click();
$('file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
$('web').onclick = () => popup($('web'), [item('globe', 'Auto: search when needed', () => setWeb(true), false, web), item('x', 'Off', () => setWeb(false), false, !web)]);
const drawDeep = () => $('deep').replaceChildren(el('span', { textContent: 'Thinking' }), el('small', { textContent: deep ? 'Extended' : 'Standard' }));
const setDeep = on => { deep = on; drawDeep(); $('box').focus(); };
$('deep').onclick = () => popup($('deep'), [item('up', 'Standard, faster', () => setDeep(false), false, !deep), item('bulb', 'Extended thinking', () => setDeep(true), false, deep)]);
drawDeep();
let drags = 0;
const hasFiles = e => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { drags++; $('drop').hidden = false; } });
addEventListener('dragleave', e => { if (hasFiles(e) && --drags <= 0) { drags = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); drags = 0; $('drop').hidden = true; addFiles([...e.dataTransfer.files]); });

/* ---------- Shell ---------- */
const setIcon = (id, n, label = '') => { $(id).innerHTML = icon(n); if (label) $(id).append(el('span', { textContent: label })); };
setIcon('newChat', 'plus', 'New'); setIcon('navProjects', 'box', 'Projects'); setIcon('navLibrary', 'books', 'Your library'); setIcon('navExplore', 'spark', 'Explore'); setIcon('mic', 'mic'); setIcon('ghost', 'glasses'); setIcon('snowBtn', 'snow'); setIcon('openSide', 'panel'); setIcon('closeSide', 'panel'); setIcon('chatMenu', 'chev'); setIcon('down', 'down'); setIcon('attach', 'plus');
 setIcon('findBtn', 'find');
const MODES = [['light', 'sun', 'Light'], ['dark', 'moon', 'Dark'], ['system', 'laptop', 'System']];
$('acct').onclick = () => popup($('acct'), [el('p', { className: 'mail', textContent: window.ext.email() }), el('p', { textContent: 'Appearance' }), ...MODES.map(([m, ic, t]) => item(ic, t, () => Theme.set(m), false, Theme.get() === m)), el('hr'), item('out', 'Sign out', () => window.ext.signOut())]);
function drawAcct() {
  const v = $('acct').querySelector('.av'), t = $('acct').children[1];
  if (person) { t.textContent = person; v.textContent = person[0].toUpperCase(); } else v.innerHTML = icon('gear');
  greet();
}
$('acct').querySelector('.cv').innerHTML = icon('chev');
drawAcct(); ready.then(drawAcct);
$('newChat').onclick = () => { openChat(null); drawer(false); };
const small = matchMedia('(max-width:860px)');
const slim = on => { document.body.classList.toggle('slim', on); try { localStorage.setItem('ext-slim', on ? '1' : ''); } catch {} };
try { document.body.classList.toggle('slim', !!localStorage.getItem('ext-slim')); } catch {}
$('openSide').onclick = () => { drawer(true); $('closeSide').focus(); };
$('closeSide').onclick = () => { if (small.matches) { drawer(false); $('openSide').focus(); } else slim(!document.body.classList.contains('slim')); };
$('findBtn').onclick = () => { if (!small.matches) slim(false); $('search').focus(); };
$('scrim').onclick = () => drawer(false);
$('chatMenu').onclick = () => menuFor(current, $('chatMenu'));
$('search').oninput = drawList;
addEventListener('pointerdown', e => { if (!$('menu').contains(e.target) && !menuFrom?.contains(e.target)) closeMenu(); });
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('menu').hidden) closeMenu(true); else drawer(false); }
  if (!$('menu').hidden && /^Arrow(Up|Down)$/.test(e.key)) {
    e.preventDefault(); const b = [...$('menu').querySelectorAll('button')], i = b.indexOf(document.activeElement);
    b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length].focus();
  }
});
function greet() {
  const d = new Date(), h = d.getHours(), x = d.getMonth() * 100 + d.getDate();
  const hi = tempOn ? 'Temporary chat' : x >= 1115 && x <= 1130 ? 'Happy holidays' : x === 1131 || x <= 2 ? 'Happy New Year' : `Good ${h < 5 ? 'evening' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}`;
  $('greet').textContent = hi + (person && !tempOn ? ', ' + person.split(' ')[0] : '');
}
setWeb(true); drawChips();
addEventListener('DOMContentLoaded', () => { drawProj(); drawList(); });

const start = d => { if (d?.draft) { $('box').value = d.draft; grow(); } if (d?.chat) ready.then(() => { if (!temps.has(d.chat)) openChat(d.chat); }); };
const hot = window.ext?.hot;
hot?.snapshot?.(() => ({ draft: $('box').value, chat: temps.has(current) ? null : current }));
addEventListener('DOMContentLoaded', () => hot?.ready ? hot.ready(start) : start(hot?.data ?? {}));
