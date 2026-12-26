import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { RULES } from './rules.js';
import { db, DATA, hashPassword } from './db.js';

const env = process.env, PORT = +env.PORT || 3000, DAILY = +env.DAILY_MESSAGES || 100, DAILY_ALL = +env.DAILY_TOTAL || 1000;
const PUBLIC = path.join(import.meta.dirname, 'public');
const MODEL = 'claude-opus-5-6', QUOTA = 100e6;
if (!env.ANTHROPIC_API_KEY) { console.error('Set ANTHROPIC_API_KEY in .env before starting.'); process.exit(1); }
const ai = new Anthropic();

const sql = s => db.prepare(s);
const q = {
  user: sql('SELECT * FROM users WHERE email=?'), add: sql('INSERT INTO users(email,salt,hash,created) VALUES(?,?,?,?)'),
  open: sql('INSERT INTO sessions VALUES(?,?,?)'), close: sql('DELETE FROM sessions WHERE token=?'), sweep: sql('DELETE FROM sessions WHERE expires<?'), renew: sql('UPDATE sessions SET expires=? WHERE token=?'),
  who: sql('SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.user WHERE token=? AND expires>?'),
  get: sql('SELECT body FROM docs WHERE user=? AND col=? AND id=?'), list: sql('SELECT id,body FROM docs WHERE user=? AND col=?'),
  put: sql('INSERT INTO docs VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET body=excluded.body'), del: sql('DELETE FROM docs WHERE user=? AND col=? AND id=?'),
  bury: sql('INSERT OR IGNORE INTO deleted VALUES(?,?)'), buried: sql('SELECT 1 FROM deleted WHERE user=? AND chat=?'), empty: sql("DELETE FROM docs WHERE user=? AND col IN (?||'/msgs', ?||'/files')"),
  size: sql('SELECT COALESCE(SUM(LENGTH(body)),0) n FROM docs WHERE user=?'),
  use: sql('INSERT INTO usage VALUES(?,?,?,1) ON CONFLICT DO UPDATE SET n=n+1 RETURNING n')
};

class Fail extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const digest = t => createHash('sha256').update(t).digest('hex');
const token = req => /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
const signedIn = req => { const t = token(req), u = t && q.who.get(digest(t), Date.now()); if (!u) throw new Fail(401, 'session_expired'); return u; };
const json = (res, status, body, head = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...head }); res.end(JSON.stringify(body)); };
async function body(req, max) {
  const parts = []; let n = 0;
  for await (const c of req) { if ((n += c.length) > max) throw new Fail(413, 'prompt_too_large'); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts)); } catch { throw new Fail(400, 'invalid_request'); }
}
const cookie = (req, v, age) => `sid=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

// A signed-in tab always says whose account it shows, so it can't write into another one after an account switch.
const owns = (req, u) => { if (req.headers['x-user'] !== String(u.id)) throw new Fail(401, 'session_expired'); return u; };

// Slow down password guessing and bulk sign-ups. Counts reset every 15 minutes.
const tries = new Map();
setInterval(() => { tries.clear(); q.sweep.run(Date.now()); }, 9e5).unref();
const count = (key, max) => { const n = (tries.get(key) || 0) + 1; tries.set(key, n); if (n > max) throw new Fail(429, 'slow_down'); };
const address = req => (env.TRUST_PROXY && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
const DAYS = 30, LIFE = DAYS * 864e5;

async function account(req, res, create) {
  const { email: raw, password, code } = await body(req, 1e4);
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) throw new Fail(400, 'bad_email');
  if (typeof password !== 'string' || password.length > 200) throw new Fail(400, 'bad_login');
  if (create && password.length < 8) throw new Fail(400, 'bad_password');
  let user = q.user.get(email);
  if (create) {
    count('signup ' + address(req), 20);
    if (env.SIGNUP_CODE && code !== env.SIGNUP_CODE) throw new Fail(403, 'bad_code');
    if (user) throw new Fail(409, 'taken');
    const salt = randomBytes(16), hash = await hashPassword(password, salt);
    try { user = { id: q.add.run(email, salt, hash, Date.now()).lastInsertRowid }; } catch { throw new Fail(409, 'taken'); }
  } else {
    count('login ' + email, 10); count('from ' + address(req), 60);
    const hash = await hashPassword(password, user?.salt || Buffer.alloc(16)); // same work whether or not the account exists
    if (!user || !timingSafeEqual(hash, user.hash)) throw new Fail(401, 'bad_login');
    tries.delete('login ' + email);
  }
  const t = randomBytes(32).toString('base64url');
  q.open.run(digest(t), user.id, Date.now() + LIFE);
  json(res, 200, { ok: true }, { 'set-cookie': cookie(req, t, DAYS * 86400) });
}
// Removes a chat with its messages and files in one step, and remembers that it is gone so a late save can't revive it.
function deleteChat(user, id) {
  db.exec('BEGIN IMMEDIATE');
  try { q.bury.run(user.id, id); q.empty.run(user.id, id, id); q.del.run(user.id, '', id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function spend(user, kind) {
  const day = new Date().toISOString().slice(0, 10);
  if (q.use.get(user.id, day, kind).n > DAILY) throw new Fail(429, 'usage_limit');
  if (q.use.get(0, day, kind).n > DAILY_ALL) throw new Fail(429, 'busy_day');
}
const split = p => { const m = /^([\w-]{1,60})(?:\/(msgs|files)\/([\w-]{1,60}))?$/.exec(p || ''); if (!m) throw new Fail(400, 'invalid_argument'); return m[2] ? [`${m[1]}/${m[2]}`, m[3]] : ['', m[1]]; };
const failure = e => e instanceof Fail ? e.code : e instanceof Anthropic.RateLimitError ? 'rate_limited' : e instanceof Anthropic.BadRequestError ? 'invalid_request' : 'upstream_error';
const base = { model: MODEL, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

async function chat(req, res, user) {
  const { turns, images = [], web, deep } = await body(req, 12e6);
  const okTurns = Array.isArray(turns) && turns.length && turns.every(t => ['user', 'assistant'].includes(t?.role) && typeof t.content === 'string' && t.content) && turns[0].role === 'user' && turns.at(-1).role === 'user';
  if (!okTurns || !Array.isArray(images) || images.length > 5 || !images.every(i => typeof i === 'string')) throw new Fail(400, 'invalid_request');
  if (turns.reduce((n, t) => n + Buffer.byteLength(t.content), 0) > 270000) throw new Fail(413, 'prompt_too_large');
  spend(user, 'chat');
  const messages = turns.map(t => ({ role: t.role, content: t.content }));
  if (images.length) messages.at(-1).content = [...images.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })), { type: 'text', text: turns.at(-1).content }];

  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  const send = o => res.writableEnded || res.write(JSON.stringify(o) + '\n');
  const beat = setInterval(() => send({ wait: 1 }), 15000);
  let stream, gone = false;
  res.on('close', () => { gone = true; stream?.abort(); });
  try {
    const cited = new Map(), found = new Map();
    let last, any = false, gap = false, container;
    for (let round = 0; round < 6 && !gone; round++) {
      stream = ai.beta.messages.stream({
        ...base, max_tokens: 32000, system: RULES, messages, cache_control: { type: 'ephemeral' },
        output_config: { effort: deep ? 'high' : 'medium' },
        ...(web ? { tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 5 }] } : {}), ...(container ? { container } : {})
      });
      for await (const e of stream) {
        if (e.type === 'content_block_start' && e.content_block.type !== 'text' && any) gap = true;
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta' && e.delta.text) { send({ t: (gap ? '\n\n' : '') + e.delta.text }); gap = false; any = true; }
      }
      last = await stream.finalMessage();
      for (const b of last.content) {
        for (const c of b.type === 'text' ? b.citations || [] : []) if (c.url) cited.set(c.url, c.title || '');
        if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) found.set(r.url, r.title || '');
      }
      if (last.stop_reason !== 'pause_turn') break;
      container = last.container?.id;
      messages.push({ role: 'assistant', content: last.content });
    }
    if (last?.stop_reason === 'refusal') send({ error: 'refused' });
    else if (!any) send({ error: 'empty_completion' });
    else send({ done: 1, truncated: last.stop_reason !== 'end_turn', sources: [...(cited.size ? cited : found)].slice(0, 8).map(([url, title]) => ({ url, title })) });
  } catch (e) {
    if (!gone) { console.error('reply failed:', e?.status || '', e?.message); send({ error: failure(e) }); }
  } finally { clearInterval(beat); res.end(); }
}
async function title(req, res, user) {
  const { prompt } = await body(req, 2e4);
  if (typeof prompt !== 'string' || !prompt || prompt.length > 6000) throw new Fail(400, 'invalid_request');
  spend(user, 'title');
  const m = await ai.beta.messages.create({ ...base, max_tokens: 2000, output_config: { effort: 'low' }, messages: [{ role: 'user', content: prompt }] });
  const text = m.stop_reason === 'refusal' ? '' : m.content.filter(b => b.type === 'text').map(b => b.text).join('');
  if (!text) throw new Fail(502, 'empty_completion');
  json(res, 200, { text });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const ASSETS = new Map(fs.readdirSync(PUBLIC).filter(f => TYPES[path.extname(f)]).map(f => ['/' + f, f]));
ASSETS.set('/', 'index.html');
const CSP = "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; font-src https://cdn.jsdelivr.net https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('content-security-policy', CSP);
  try {
    const url = new URL(req.url, 'http://x'), at = url.pathname, m = req.method;
    if (!at.startsWith('/api/')) {
      const f = m === 'GET' && ASSETS.get(at);
      if (!f) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)], 'cache-control': 'no-cache' });
      return fs.createReadStream(path.join(PUBLIC, f)).pipe(res);
    }
    // A custom header can't be sent cross-site without permission, which blocks forged requests.
    if (m !== 'GET' && req.headers['x-ext'] !== '1') throw new Fail(403, 'forbidden');
    if (m === 'POST' && at === '/api/login') return await account(req, res, false);
    if (m === 'POST' && at === '/api/signup') return await account(req, res, true);
    if (m === 'GET' && at === '/api/options') return json(res, 200, { code: !!env.SIGNUP_CODE });
    const user = signedIn(req);
    if (m === 'GET' && at === '/api/me') { // each visit keeps the sign-in going for another 30 days
      const t = token(req); q.renew.run(Date.now() + LIFE, digest(t));
      return json(res, 200, { id: user.id, email: user.email }, { 'set-cookie': cookie(req, t, DAYS * 86400) });
    }
    owns(req, user);
    if (m === 'POST' && at === '/api/logout') { q.close.run(digest(token(req))); return json(res, 200, {}, { 'set-cookie': cookie(req, '', 0) }); }
    if (m === 'POST' && at === '/api/chat') return await chat(req, res, user);
    if (m === 'POST' && at === '/api/title') return await title(req, res, user);
    const p = url.searchParams.get('path') || '';
    if (at === '/api/list' && m === 'GET') {
      if (p && !/^[\w-]{1,60}\/(msgs|files)$/.test(p)) throw new Fail(400, 'invalid_argument');
      return json(res, 200, q.list.all(user.id, p).map(r => ({ id: r.id, data: JSON.parse(r.body) })));
    }
    if (at === '/api/doc') {
      const [col, id] = split(p);
      if (m === 'GET') return json(res, 200, { data: JSON.parse(q.get.get(user.id, col, id)?.body || 'null') });
      if (m === 'DELETE') { if (col) q.del.run(user.id, col, id); else deleteChat(user, id); return json(res, 200, {}); }
      if (m === 'PUT') {
        const text = JSON.stringify(await body(req, 1e6));
        if (text[0] !== '{') throw new Fail(400, 'invalid_argument');
        if (q.size.get(user.id).n + text.length > QUOTA) throw new Fail(507, 'quota_exceeded');
        if (q.buried.get(user.id, col ? col.split('/')[0] : id)) throw new Fail(410, 'deleted');
        q.put.run(user.id, col, id, text); return json(res, 200, {});
      }
    }
    throw new Fail(404, 'not_found');
  } catch (e) {
    if (!(e instanceof Fail)) console.error(e);
    if (res.headersSent) res.end(); else json(res, e.status >= 400 && e instanceof Fail ? e.status : 502, { code: failure(e) });
  }
});
server.listen(PORT, () => console.log(`ex-t is running on http://localhost:${PORT}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(); db.close(); process.exit(0); });
