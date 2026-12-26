// Usage: npm run reset-password -- someone@example.com   (prints a new temporary password and signs them out everywhere)
import { randomBytes } from 'node:crypto';
import { pool, row, rows, hashPassword } from './db.js';
const email = (process.argv[2] || '').trim().toLowerCase(), user = await row('SELECT id FROM users WHERE email=$1', email);
if (!user) { console.error('No account uses that email.'); process.exit(1); }
const password = randomBytes(9).toString('base64url'), salt = randomBytes(16);
await rows('UPDATE users SET salt=$1, hash=$2 WHERE id=$3', salt, await hashPassword(password, salt), user.id);
await rows('DELETE FROM sessions WHERE uid=$1', user.id);
await pool.end();
console.log(`New password for ${email}: ${password}`);
