// Sign-in. The password is kept only as a scrypt hash. To change it, set ADMIN_PASSWORD
// (and ADMIN_USERNAME if you like) in Netlify, then deploy again.
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { store } from './data.mjs';

const DEFAULT_USER = 'Admin';
const DEFAULT_HASH = 'abf3ed91594cddb61abe8c3d9f86ed0e:266a3a05fab7f57f8a312eca3b355f4b2082e716fdb6f8e773a9e15b89c7f10a';
const DAYS = 7;
const COOKIE = 's4u_session';

const sha = s => createHash('sha256').update(s).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);

export function checkLogin(user, password) {
  const wantUser = process.env.ADMIN_USERNAME || DEFAULT_USER;
  const userOk = same(sha(String(user).trim().toLowerCase()), sha(wantUser.trim().toLowerCase()));
  let passOk;
  if (process.env.ADMIN_PASSWORD) passOk = same(sha(String(password)), sha(process.env.ADMIN_PASSWORD));
  else {
    const [salt, hash] = DEFAULT_HASH.split(':').map(h => Buffer.from(h, 'hex'));
    passOk = same(scryptSync(String(password), salt, 32), hash);
  }
  return userOk && passOk;
}

// A random secret made on first use. Changing the password also signs everyone out.
let secret;
async function signingKey() {
  if (!secret) {
    const s = store();
    secret = await s.get('auth/secret');
    if (!secret) {
      await s.set('auth/secret', randomBytes(32).toString('hex'), { onlyIfNew: true });
      secret = await s.get('auth/secret');
    }
    if (!secret) throw new Error('No signing secret');
  }
  return secret + (process.env.ADMIN_PASSWORD || DEFAULT_HASH);
}
const sign = async text => createHmac('sha256', await signingKey()).update(text).digest('base64url');

const cookie = (value, age) => `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
export async function sessionCookie() {
  const until = String(Date.now() + DAYS * 86400000);
  return cookie(until + '.' + await sign(until), DAYS * 86400);
}
export const endedCookie = () => cookie('', 0);

export async function signedIn(req) {
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=(\\d+)\\.([\\w-]+)').exec(req.headers.get('cookie') || '');
  if (!m || Number(m[1]) < Date.now()) return false;
  return same(Buffer.from(m[2]), Buffer.from(await sign(m[1])));
}
