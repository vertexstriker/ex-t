import { scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';

if (!process.env.DATABASE_URL) { console.error('Set DATABASE_URL to a Postgres connection string before starting.'); process.exit(1); }
// Connections close soon after use, so a free database can go to sleep between visits.
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 8, idleTimeoutMillis: 20000, connectionTimeoutMillis: 20000 });
pool.on('error', e => console.error('database connection lost:', e.message));

const TABLES = `
CREATE TABLE IF NOT EXISTS users(id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt BYTEA NOT NULL, hash BYTEA NOT NULL, created BIGINT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS docs(uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, col TEXT, id TEXT, body TEXT NOT NULL, PRIMARY KEY(uid, col, id));
CREATE TABLE IF NOT EXISTS deleted(uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chat TEXT, PRIMARY KEY(uid, chat));
CREATE TABLE IF NOT EXISTS usage(uid INTEGER, day TEXT, kind TEXT, n INTEGER NOT NULL, PRIMARY KEY(uid, day, kind));
ALTER TABLE users ADD COLUMN IF NOT EXISTS google TEXT UNIQUE;
ALTER TABLE users ALTER COLUMN salt DROP NOT NULL, ALTER COLUMN hash DROP NOT NULL;`; // people who sign in with Google have no password
export async function connect() {
  for (let i = 1; ; i++) {
    try { return await pool.query(TABLES); } catch (e) {
      if (i === 5) throw e;
      console.error('waiting for the database:', e.message); await new Promise(r => setTimeout(r, i * 1000));
    }
  }
}
export const rows = async (text, ...values) => (await pool.query(text, values)).rows;
export const row = async (text, ...values) => (await rows(text, ...values))[0];

// Runs one account's changes one after another, all or nothing. A late save therefore can't slip in around a delete.
export async function change(uid, work) {
  const c = await pool.connect();
  let broken;
  try {
    await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(7201, $1)', [uid]);
    const out = await work((text, ...values) => c.query(text, values).then(r => r.rows));
    await c.query('COMMIT'); return out;
  } catch (e) { await c.query('ROLLBACK').catch(x => { broken = x; }); throw e; } finally { c.release(broken); }
}
const run = promisify(scrypt);
// Passwords are never stored, only this salted hash.
export const hashPassword = (password, salt) => run(password, salt, 64);
