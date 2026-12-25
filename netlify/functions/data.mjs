import { gunzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { endedCookie, signedIn } from '../lib/auth.mjs';
import { changeRuns, changeSettings, latestRun, months, originalPrices, runsIn, settings, store, syncSnapshot, today } from '../lib/data.mjs';

const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
class Bad extends Error {}
const skuKey = v => String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
const receiptKey = v => skuKey(v).replace(/[^A-Z0-9]/g, '').replace(/^R(?=\d)/, '');
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const price = v => {
  if (v === null) return null;
  if (typeof v !== 'number' || !(v >= 0 && v < 1e6)) throw new Bad('BAD_PRICE');
  return Math.round(v * 100) / 100;
};
const item = p => {
  const sku = text(p && p.sku, 60);
  if (!sku) throw new Bad('BAD_SKU');
  return { sku, name: text(p.name, 160), cost: price(p.cost ?? null), price: price(p.price ?? null) };
};
const ID = /^\d{4}-\d{2}-\d{2}_\d+_[0-9a-f]{8}$/;

const OPS = {
  'price.set'(s, b) {
    if (b.field !== 'cost' && b.field !== 'price') throw new Bad('BAD_REQUEST');
    const p = s.prices.find(x => skuKey(x.sku) === skuKey(b.sku));
    if (!p) throw new Bad('GONE');
    p[b.field] = price(b.value);
  },
  'price.add'(s, b) {
    const p = item(b.item);
    if (s.prices.some(x => skuKey(x.sku) === skuKey(p.sku))) throw new Bad('EXISTS');
    s.prices.unshift(p);
  },
  'price.remove'(s, b) { s.prices = s.prices.filter(x => skuKey(x.sku) !== skuKey(b.sku)); },
  'price.replace'(s, b) {
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 5000) throw new Bad('BAD_REQUEST');
    s.prices = [...new Map(b.items.map(item).map(p => [skuKey(p.sku), p])).values()];
  },
  'price.reset'(s) { s.prices = originalPrices(); },
  'inhouse.add'(s, b) {
    const have = new Set(s.inhouse.map(receiptKey));
    (Array.isArray(b.receipts) ? b.receipts : []).slice(0, 1000).forEach(r => {
      const k = receiptKey(r);
      if (/\d{6,}/.test(k) && k.length <= 40 && !have.has(k)) { have.add(k); s.inhouse.push(text(r, 40).toUpperCase()); }
    });
  },
  'inhouse.remove'(s, b) {
    const drop = new Set((Array.isArray(b.receipts) ? b.receipts : []).map(receiptKey));
    s.inhouse = s.inhouse.filter(r => !drop.has(receiptKey(r)));
  }
};

async function saveRun(req) {
  const packed = Buffer.from(await req.arrayBuffer());
  let p;
  try { p = JSON.parse(gunzipSync(packed, { maxOutputLength: 60e6 }).toString('utf8')); } catch { throw new Bad('BAD_FILE'); }
  if (!p || !Array.isArray(p.rows) || !p.rows.length || !p.rows.every(r => Array.isArray(r) && r.length === 11)) throw new Bad('BAD_FILE');
  const now = new Date(), day = today(now), id = `${day}_${now.getTime()}_${randomBytes(4).toString('hex')}`;
  const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
  const meta = {
    id, day, at: now.toISOString(), file: text(p.file, 120), runAt: text(p.runAt, 20), from: isDay(p.from), to: isDay(p.to),
    receipts: new Set(p.rows.map(r => receiptKey(r[0]))).size
  };
  const s = store(), current = await settings();
  await s.set('run/' + id, new Blob([packed]));
  await s.setJSON('snap/' + id, { prices: current.prices, inhouse: current.inhouse });
  await changeRuns(day.slice(0, 7), list => [...list, meta].sort((a, b) => (a.at < b.at ? -1 : 1)));
  return meta;
}

export default async req => {
  const url = new URL(req.url), route = req.method + ' ' + url.pathname.replace(/^\/api\/data\//, '').replace(/\/$/, '');
  try {
    if (req.method !== 'GET' && req.headers.get('x-smart-4u') !== '1') return json({ error: 'BAD_REQUEST' }, 400);
    if (route === 'POST logout') return json({ ok: true }, 200, { 'set-cookie': endedCookie() });
    if (!await signedIn(req)) return json({ error: 'SIGN_IN' }, 401);

    const id = url.searchParams.get('id') || '';
    if (/ (run|snap)$/.test(route) && req.method !== 'POST' && !ID.test(id)) throw new Bad('BAD_REQUEST');

    switch (route) {
      case 'GET state': {
        const [s, latest] = await Promise.all([settings(), latestRun()]);
        const out = { day: today(), rev: s.rev, latest };
        if (url.searchParams.get('rev') !== String(s.rev)) out.settings = s;
        return json(out);
      }
      case 'GET runs': {
        const all = await months(), want = url.searchParams.get('month') || '';
        const month = /^\d{4}-\d{2}$/.test(want) ? want : all[0] || today().slice(0, 7);
        return json({ month, months: all.length ? all : [month], runs: (await runsIn(month)).reverse() });
      }
      case 'GET run': {
        const b = await store().get('run/' + id, { type: 'arrayBuffer' });
        return b ? new Response(b, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } }) : json({ error: 'GONE' }, 404);
      }
      case 'GET snap': {
        const s = await store().get('snap/' + id, { type: 'json' });
        return s ? json(s) : json({ error: 'GONE' }, 404);
      }
      case 'POST run': return json({ run: await saveRun(req) });
      case 'DELETE run': {
        await changeRuns(id.slice(0, 7), list => list.filter(r => r.id !== id));
        await Promise.all([store().delete('run/' + id), store().delete('snap/' + id)]);
        await syncSnapshot(await settings());
        return json({ ok: true });
      }
      case 'POST settings': {
        const b = await req.json().catch(() => null);
        if (!b || !Object.hasOwn(OPS, b.op)) throw new Bad('BAD_REQUEST');
        const s = await changeSettings(x => OPS[b.op](x, b));
        await syncSnapshot(s);
        return json({ rev: s.rev, settings: s });
      }
      default: return json({ error: 'NOT_FOUND' }, 404);
    }
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.message }, 400);
    if (e.message === 'BUSY') return json({ error: 'BUSY' }, 503);
    console.error(e);
    return json({ error: 'SERVER' }, 500);
  }
};

export const config = { path: '/api/data/*' };
