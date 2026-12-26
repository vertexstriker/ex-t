// Connects the page to its own server: accounts, saved chats and replies.
window.ext = (() => {
  const head = { 'x-ext': '1', 'content-type': 'application/json' };
  let enter, me = null;
  const entered = new Promise(ok => enter = ok);
  async function call(url, opt = {}) {
    let r;
    try { r = await fetch(url, { ...opt, headers: me ? { ...head, 'x-user': String(me.id) } : head }); } catch (e) { throw e.name === 'AbortError' ? e : { code: 'unavailable' }; }
    if (r.ok) return r;
    const { code } = await r.json().catch(() => ({ code: 'upstream_error' }));
    if (code === 'session_expired' && me) gate();
    throw { code: code === 'usage_limit' || code === 'busy_day' ? 'rate_limited' : code, reason: code };
  }
  const get = async url => (await call(url)).json();
  const post = (url, o, x) => call(url, { method: 'POST', body: JSON.stringify(o), ...x });

  /* Saved chats */
  const strip = p => p.split('/').slice(3).join('/');
  const url = (kind, p) => `/api/${kind}?path=${encodeURIComponent(strip(p))}`;
  const snap = d => ({ id: d.id, exists: d.data != null, data: () => d.data, metadata: { fromCache: false } });
  let edits = 0, writing = 0, listener = null, timer;
  async function refresh() {
    if (!listener) return;
    if (writing) return later();
    const mark = edits;
    try { const s = await listener.get(); if (mark !== edits || writing) return later(); listener.fn(s); } catch {}
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 400); };
  async function put(p, opt) { edits++; writing++; try { await call(url('doc', p), opt); } finally { writing--; if (!strip(p).includes('/')) later(); } }
  const db = {
    doc: p => ({ get: async () => snap(await get(url('doc', p))), set: o => put(p, { method: 'PUT', body: JSON.stringify(o) }), delete: () => put(p, { method: 'DELETE' }) }),
    collection: p => { const c = { limit: () => c, get: async () => ({ docs: (await get(url('list', p))).map(snap), metadata: { fromCache: false } }), onSnapshot: fn => { listener = { get: c.get, fn }; refresh(); } }; return c; }
  };
  addEventListener('focus', refresh); addEventListener('online', refresh);

  /* Replies */
  const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
  async function sample(input, o = {}) {
    if (typeof input === 'string') return (await post('/api/title', { prompt: input })).json();
    let text = '';
    try {
      const images = await Promise.all((o.images || []).map(b64));
      const r = await post('/api/chat', { turns: input, images, web: !!o.webSearch, deep: o.modelTier === 'complex' }, { signal: o.signal });
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) throw { code: 'upstream_error' };
        const lines = (rest + value).split('\n'); rest = lines.pop();
        for (const line of lines) {
          const m = JSON.parse(line);
          if (m.t) { text += m.t; o.onText?.({ text, delta: m.t }); }
          if (m.error) throw { code: m.error };
          if (m.done) return { text, truncated: m.truncated, sources: m.sources };
        }
      }
    } catch (e) {
      throw { code: o.signal?.aborted ? 'cancelled' : e?.code && typeof e.code === 'string' ? e.code : 'upstream_error', reason: e?.reason, text: text || undefined };
    }
  }
  sample.limits = async () => ({ images: { maxCount: 5 }, webSearch: { maxSearches: 5 } });
  const downloads = { save: async ({ filename, data }) => { const a = document.createElement('a'), u = URL.createObjectURL(new Blob([data])); a.href = u; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); } };

  /* Sign in */
  const SAY = { bad_login: "That email and password don't match.", bad_email: 'Enter a valid email address.', bad_password: 'Use a password of at least 8 characters.', bad_code: "That invite code isn't right.", taken: 'An account already uses that email. Log in instead.', slow_down: 'Too many attempts. Wait 15 minutes, then try again.' };
  Object.assign(SAY, { google_failed: "Google sign-in didn't finish. Try again.", has_password: 'That email already has an ex-t password. Log in with it instead.', need_code: 'New accounts need an invite code. Sign up with your email instead.' });
  // Google sends people back with their proof after the # in the address. Take it out of the address at once.
  const back = /^#/.test(location.hash) ? new URLSearchParams(location.hash.slice(1)) : new URLSearchParams();
  const proof = back.get('id_token'), refused = back.get('error');
  if (proof || refused) history.replaceState(null, '', location.pathname);
  let joining = false, needCode = false;
  function gate(note) {
    const $ = i => document.getElementById(i), d = $('gate');
    const draw = () => {
      $('gTitle').textContent = joining ? 'Create your account' : 'Welcome back';
      $('gGo').textContent = joining ? 'Sign up' : 'Log in';
      $('tabUp').setAttribute('aria-pressed', joining); $('tabIn').setAttribute('aria-pressed', !joining);
      $('gCodeRow').hidden = !joining || !needCode;
      $('gPass').autocomplete = joining ? 'new-password' : 'current-password'; $('gPass').placeholder = joining ? 'At least 8 characters' : '';
      $('gErr').textContent = '';
    };
    $('tabUp').onclick = () => { joining = true; draw(); }; $('tabIn').onclick = () => { joining = false; draw(); };
    $('gShow').onchange = e => $('gPass').type = e.target.checked ? 'text' : 'password';
    d.oncancel = e => e.preventDefault();
    d.onclose = () => d.showModal(); // stays until signed in
    d.querySelector('form').onsubmit = async e => {
      e.preventDefault(); $('gGo').disabled = true; $('gErr').textContent = '';
      try { await post(joining ? '/api/signup' : '/api/login', { email: $('gMail').value, password: $('gPass').value, code: $('gCode').value.trim() }); location.reload(); return; }
      catch (x) { $('gErr').textContent = SAY[x.code] || "ex-t can't be reached. Try again."; }
      $('gGo').disabled = false;
    };
    draw(); if (note) $('gErr').textContent = note; if (!d.open) d.showModal();
    $('gMail').focus();
    get('/api/options').then(o => { needCode = o.code; $('gAlt').hidden = !o.google; $('gCodeRow').hidden = !joining || !needCode; }).catch(() => {});
  }
  addEventListener('DOMContentLoaded', async () => {
    let note = refused && refused !== 'access_denied' ? SAY.google_failed : '';
    if (proof) try { await post('/api/google', { token: proof }); } catch (e) { note = SAY[e.code] || "ex-t can't be reached. Try again."; }
    try { me = await get('/api/me'); } catch (e) {
      if (e?.code !== 'session_expired') { document.getElementById('storeNote').textContent = "ex-t can't be reached. Reload to try again."; if (e?.code === 'unavailable') return; }
      return gate(note);
    }
    enter();
  });
  const parts = { db, sample, downloads, user: { id: async () => 'me', name: async () => me.email.split('@')[0] }, dictation: speech() };
  // Browsers with built-in speech recognition (Chrome, Edge, Safari) get a microphone button.
  function speech() {
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Rec) return null;
    const on = {}; let rec = null, why;
    const state = (state, reason) => on.state?.({ state, reason });
    return {
      onPartial: f => on.partial = f, onFinal: f => on.final = f, onState: f => on.state = f,
      stop: async () => rec?.stop(),
      start: async () => {
        rec = new Rec(); why = 'stopped'; rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language;
        rec.onresult = e => { let live = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) on.final?.({ text: t }); else live += t; } if (live) on.partial?.({ text: live }); };
        rec.onerror = e => { if (e.error !== 'aborted' && e.error !== 'no-speech') why = e.error === 'not-allowed' ? 'not_granted' : 'upstream_error'; };
        rec.onend = () => { rec = null; state('idle', why); };
        state('listening'); rec.start();
      }
    };
  }
  const signOut = async () => { try { await post('/api/logout', {}); location.reload(); } catch (e) { if (e?.code === 'session_expired') location.reload(); else toast("You couldn't be signed out. Check your connection and try again."); } };
  return { signOut, email: () => me?.email || '', use: async n => { await entered; return parts[n] || null; } };
})();
