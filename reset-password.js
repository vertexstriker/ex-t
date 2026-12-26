// Usage: npm run reset-password -- someone@example.com   (prints a new temporary password and signs them out everywhere)
import { randomBytes } from 'node:crypto';
import { db, hashPassword } from './db.js';
const email = (process.argv[2] || '').trim().toLowerCase(), user = db.prepare('SELECT id FROM users WHERE email=?').get(email);
if (!user) { console.error('No account uses that email.'); process.exit(1); }
const password = randomBytes(9).toString('base64url'), salt = randomBytes(16);
db.prepare('UPDATE users SET salt=?, hash=? WHERE id=?').run(salt, await hashPassword(password, salt), user.id);
db.prepare('DELETE FROM sessions WHERE user=?').run(user.id);
console.log(`New password for ${email}: ${password}`);
