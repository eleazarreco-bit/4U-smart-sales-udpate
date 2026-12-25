import { checkLogin, sessionCookie } from '../lib/auth.mjs';

export default async req => {
  if (req.headers.get('x-smart-4u') !== '1') return Response.json({ error: 'BAD_REQUEST' }, { status: 400 });
  let body;
  try { body = await req.json(); } catch { body = null; }
  if (!body || String(body.password).length > 200 || !checkLogin(body.user, body.password)) {
    return Response.json({ error: 'WRONG_LOGIN' }, { status: 401, headers: { 'cache-control': 'no-store' } });
  }
  return Response.json({ ok: true }, { headers: { 'set-cookie': await sessionCookie(), 'cache-control': 'no-store' } });
};

export const config = {
  path: '/api/login', method: 'POST',
  rateLimit: { action: 'rate_limit', aggregateBy: ['ip', 'domain'], windowSize: 60, windowLimit: 10 }
};
