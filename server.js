import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import * as google from './google.js';
import { RULES } from './rules.js';
import { pool, connect, rows, row, change, hashPassword } from './db.js';

const env = process.env, PORT = +env.PORT || 3000, DAILY = +env.DAILY_MESSAGES || 50, DAILY_ALL = +env.DAILY_TOTAL || 200;
const PUBLIC = path.join(import.meta.dirname, 'public');
const MODEL = env.MODEL || 'claude-haiku-5-5', QUOTA = (+env.STORAGE_MB || 25) * 1e6; // storage per person
const ready = !!env.ANTHROPIC_API_KEY?.trim();
if (!ready) console.log('No ANTHROPIC_API_KEY yet: people can sign in, but ex-t cannot reply until it is set.');
const ai = ready && new Anthropic({ apiKey: env.ANTHROPIC_API_KEY.trim() });

class Fail extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const digest = t => createHash('sha256').update(t).digest('hex');
const token = req => /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
const signedIn = async req => { const t = token(req), u = t && await row('SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.uid WHERE token=$1 AND expires>$2', digest(t), Date.now()); if (!u) throw new Fail(401, 'session_expired'); return u; };
const json = (res, status, body, head = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...head }); res.end(JSON.stringify(body)); };
async function body(req, max) {
  const parts = []; let n = 0;
  for await (const c of req) { if ((n += c.length) > max) throw new Fail(413, 'prompt_too_large'); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts)); } catch { throw new Fail(400, 'invalid_request'); }
}
const https = req => req.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https';
const cookie = (req, v, age, name = 'sid') => `${name}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${https(req) ? '; Secure' : ''}`;

// A signed-in tab always says whose account it shows, so it can't write into another one after an account switch.
const owns = (req, u) => { if (req.headers['x-user'] !== String(u.id)) throw new Fail(401, 'session_expired'); return u; };

// Slow down password guessing and bulk sign-ups. Counts reset every 15 minutes.
const tries = new Map();
setInterval(() => { tries.clear(); rows('DELETE FROM sessions WHERE expires<$1', Date.now()).catch(e => console.error('cleanup failed:', e.message)); }, 9e5).unref();
const count = (key, max) => { const n = (tries.get(key) || 0) + 1; tries.set(key, n); if (n > max) throw new Fail(429, 'slow_down'); };
const address = req => (env.TRUST_PROXY && (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',').at(-1).trim())) || req.socket.remoteAddress;
const DAYS = 30, LIFE = DAYS * 864e5;

async function account(req, res, create) {
  const { email: raw, password, code } = await body(req, 1e4);
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) throw new Fail(400, 'bad_email');
  if (typeof password !== 'string' || password.length > 200) throw new Fail(400, 'bad_login');
  if (create && password.length < 8) throw new Fail(400, 'bad_password');
  let user = await row('SELECT * FROM users WHERE email=$1', email);
  if (create) {
    count('signup ' + address(req), 20);
    if (env.SIGNUP_CODE && code !== env.SIGNUP_CODE) throw new Fail(403, 'bad_code');
    if (user) throw new Fail(409, 'taken');
    const salt = randomBytes(16), hash = await hashPassword(password, salt);
    user = await row('INSERT INTO users(email,salt,hash,created) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', email, salt, hash, Date.now());
    if (!user) throw new Fail(409, 'taken');
  } else {
    count('login ' + email, 10); count('from ' + address(req), 60);
    const hash = await hashPassword(password, user?.salt || Buffer.alloc(16)); // same work whether or not the account exists
    if (!user?.hash || !timingSafeEqual(hash, user.hash)) throw new Fail(401, 'bad_login');
    tries.delete('login ' + email);
  }
  await begin(req, res, user);
}
async function begin(req, res, user) {
  const t = randomBytes(32).toString('base64url');
  await rows('INSERT INTO sessions VALUES($1,$2,$3)', digest(t), user.id, Date.now() + LIFE);
  json(res, 200, { ok: true }, { 'set-cookie': cookie(req, t, DAYS * 86400) });
}
// The nonce ties Google's answer to the browser that asked for it.
function toGoogle(req, res) {
  const nonce = randomBytes(24).toString('base64url');
  res.writeHead(302, { location: google.start(`${https(req) ? 'https' : 'http'}://${req.headers.host}`, nonce), 'set-cookie': cookie(req, nonce, 900, 'gn'), 'cache-control': 'no-store' });
  res.end();
}
async function fromGoogle(req, res) {
  const { token: proof } = await body(req, 1e4);
  count('from ' + address(req), 60);
  const who = await google.check(proof, /(?:^|;\s*)gn=([\w-]+)/.exec(req.headers.cookie || '')?.[1]);
  if (!who) throw new Fail(401, 'google_failed');
  let user = await row('SELECT id FROM users WHERE google=$1', who.sub);
  if (!user) {
    // Emails given with a password are never checked, so such an account is not handed over or shared on a matching email.
    if (await row('SELECT 1 FROM users WHERE email=$1', who.email)) throw new Fail(409, 'has_password');
    if (env.SIGNUP_CODE) throw new Fail(403, 'need_code');
    count('signup ' + address(req), 20);
    user = await row('INSERT INTO users(email,google,created) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id', who.email, who.sub, Date.now())
      || await row('SELECT id FROM users WHERE google=$1', who.sub);
    if (!user) throw new Fail(409, 'has_password');
  }
  await begin(req, res, user);
}
// Removes a chat with its messages and files in one step, and remembers that it is gone so a late save can't revive it.
const deleteChat = (user, id) => change(user.id, async sql => {
  await sql('INSERT INTO deleted VALUES($1,$2) ON CONFLICT DO NOTHING', user.id, id);
  await sql("DELETE FROM docs WHERE uid=$1 AND (col IN ($2||'/msgs', $2||'/files') OR (col='' AND id=$2))", user.id, id);
});
const save = (user, col, id, text) => change(user.id, async sql => {
  if ((await sql('SELECT 1 FROM deleted WHERE uid=$1 AND chat=$2', user.id, col ? col.split('/')[0] : id)).length) throw new Fail(410, 'deleted');
  const [{ n }] = await sql('SELECT COALESCE(SUM(OCTET_LENGTH(body)),0)::float8 n FROM docs WHERE uid=$1 AND NOT (col=$2 AND id=$3)', user.id, col, id);
  if (n + Buffer.byteLength(text) > QUOTA) throw new Fail(507, 'quota_exceeded');
  await sql('INSERT INTO docs VALUES($1,$2,$3,$4) ON CONFLICT(uid,col,id) DO UPDATE SET body=excluded.body', user.id, col, id, text);
});

async function spend(user, kind) {
  if (!ready) throw new Fail(503, 'not_ready');
  const day = new Date().toISOString().slice(0, 10);
  const used = async id => (await row('INSERT INTO usage VALUES($1,$2,$3,1) ON CONFLICT(uid,day,kind) DO UPDATE SET n=usage.n+1 RETURNING n', id, day, kind)).n;
  if (await used(user.id) > DAILY) throw new Fail(429, 'usage_limit');
  if (await used(0) > DAILY_ALL) throw new Fail(429, 'busy_day');
}
const split = p => { const m = /^([\w-]{1,60})(?:\/(msgs|files)\/([\w-]{1,60}))?$/.exec(p || ''); if (!m) throw new Fail(400, 'invalid_argument'); return m[2] ? [`${m[1]}/${m[2]}`, m[3]] : ['', m[1]]; };
const failure = e => e instanceof Fail ? e.code : e instanceof Anthropic.RateLimitError ? 'rate_limited' : e instanceof Anthropic.BadRequestError ? 'invalid_request' : 'upstream_error';
// Haiku models have no fallback for declined requests; the larger models do.
const base = { model: MODEL, ...(MODEL.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }) };

async function chat(req, res, user) {
  const { turns, images = [], web, deep } = await body(req, 12e6);
  const okTurns = Array.isArray(turns) && turns.length && turns.every(t => ['user', 'assistant'].includes(t?.role) && typeof t.content === 'string' && t.content) && turns[0].role === 'user' && turns.at(-1).role === 'user';
  if (!okTurns || !Array.isArray(images) || images.length > 5 || !images.every(i => typeof i === 'string')) throw new Fail(400, 'invalid_request');
  if (turns.reduce((n, t) => n + Buffer.byteLength(t.content), 0) > 270000) throw new Fail(413, 'prompt_too_large');
  await spend(user, 'chat');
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
        ...base, max_tokens: 16000, system: RULES, messages, cache_control: { type: 'ephemeral' },
        output_config: { effort: deep ? 'high' : 'medium' },
        ...(web ? { tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 3 }] } : {}), ...(container ? { container } : {})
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
  await spend(user, 'title');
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
    if (m === 'GET' && at === '/api/options') return json(res, 200, { code: !!env.SIGNUP_CODE, google: !!google.CLIENT });
    if (google.CLIENT && m === 'GET' && at === '/api/google') return toGoogle(req, res);
    if (google.CLIENT && m === 'POST' && at === '/api/google') return await fromGoogle(req, res);
    const user = await signedIn(req);
    if (m === 'GET' && at === '/api/me') { // each visit keeps the sign-in going for another 30 days
      const t = token(req); await rows('UPDATE sessions SET expires=$1 WHERE token=$2', Date.now() + LIFE, digest(t));
      return json(res, 200, { id: user.id, email: user.email }, { 'set-cookie': cookie(req, t, DAYS * 86400) });
    }
    owns(req, user);
    if (m === 'POST' && at === '/api/logout') { await rows('DELETE FROM sessions WHERE token=$1', digest(token(req))); return json(res, 200, {}, { 'set-cookie': cookie(req, '', 0) }); }
    if (m === 'POST' && at === '/api/chat') return await chat(req, res, user);
    if (m === 'POST' && at === '/api/title') return await title(req, res, user);
    const p = url.searchParams.get('path') || '';
    if (at === '/api/list' && m === 'GET') {
      if (p && !/^[\w-]{1,60}\/(msgs|files)$/.test(p)) throw new Fail(400, 'invalid_argument');
      return json(res, 200, (await rows('SELECT id,body FROM docs WHERE uid=$1 AND col=$2', user.id, p)).map(r => ({ id: r.id, data: JSON.parse(r.body) })));
    }
    if (at === '/api/doc') {
      const [col, id] = split(p);
      if (m === 'GET') return json(res, 200, { data: JSON.parse((await row('SELECT body FROM docs WHERE uid=$1 AND col=$2 AND id=$3', user.id, col, id))?.body || 'null') });
      if (m === 'DELETE') { if (col) await rows('DELETE FROM docs WHERE uid=$1 AND col=$2 AND id=$3', user.id, col, id); else await deleteChat(user, id); return json(res, 200, {}); }
      if (m === 'PUT') {
        const text = JSON.stringify(await body(req, 1e6));
        if (text[0] !== '{') throw new Fail(400, 'invalid_argument');
        await save(user, col, id, text); return json(res, 200, {});
      }
    }
    throw new Fail(404, 'not_found');
  } catch (e) {
    if (!(e instanceof Fail)) console.error(e);
    if (res.headersSent) res.end(); else json(res, e.status >= 400 && e instanceof Fail ? e.status : 502, { code: failure(e) });
  }
});
try { await connect(); } catch (e) { console.error('The database could not be reached. Check DATABASE_URL.', e.message); process.exit(1); }
server.listen(PORT, () => console.log(`ex-t is running on http://localhost:${PORT}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(); pool.end().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); });
