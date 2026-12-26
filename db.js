import fs from 'node:fs';
import path from 'node:path';
import { scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';

export const DATA = process.env.DATA_DIR || './data';
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(path.join(DATA, 'ex-t.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, hash BLOB NOT NULL, created INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER);
CREATE TABLE IF NOT EXISTS docs(user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, col TEXT, id TEXT, body TEXT, PRIMARY KEY(user, col, id));
CREATE TABLE IF NOT EXISTS deleted(user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chat TEXT, PRIMARY KEY(user, chat));
CREATE TABLE IF NOT EXISTS usage(user INTEGER, day TEXT, kind TEXT, n INTEGER, PRIMARY KEY(user, day, kind));`);
const run = promisify(scrypt);
// Passwords are never stored, only this salted hash.
export const hashPassword = (password, salt) => run(password, salt, 64);
