// Sign in with Google. Needs only a client ID, which is public. Google signs who the person is, and that signature is checked here.
import { createPublicKey, verify } from 'node:crypto';
export const CLIENT = process.env.GOOGLE_CLIENT_ID?.trim() || '';
let keys = [], until = 0;
async function key(kid) {
  const find = () => keys.find(k => k.kid === kid);
  if (Date.now() > until || (!find() && Date.now() > until - 354e4)) { // hourly, or after a minute if Google has a new key
    const r = await fetch('https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('Google keys: ' + r.status);
    keys = (await r.json()).keys; until = Date.now() + 36e5;
  }
  return find();
}
export const start = (site, nonce) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: CLIENT, redirect_uri: site + '/', response_type: 'id_token', scope: 'openid email', nonce, prompt: 'select_account' });
// Returns { sub, email } for a genuine, current sign-in meant for this site and this browser, otherwise null.
export async function check(token, nonce) {
  const p = typeof token === 'string' ? token.split('.') : [];
  if (p.length !== 3 || !nonce) return null;
  let head, who;
  try { [head, who] = p.slice(0, 2).map(x => JSON.parse(Buffer.from(x, 'base64url'))); } catch { return null; }
  if (head?.alg !== 'RS256') return null;
  const jwk = await key(head.kid);
  if (!jwk || !verify('RSA-SHA256', Buffer.from(p[0] + '.' + p[1]), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(p[2], 'base64url'))) return null;
  const now = Date.now() / 1000;
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(who.iss) || who.aud !== CLIENT || !(who.exp > now - 60) || who.nonce !== nonce) return null;
  return who.sub && typeof who.email === 'string' && who.email_verified === true ? { sub: String(who.sub), email: who.email.toLowerCase() } : null;
}
