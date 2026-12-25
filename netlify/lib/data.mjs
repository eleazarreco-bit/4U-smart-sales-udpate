import { getStore } from '@netlify/blobs';
import DEFAULT_PRICES from './default-prices.mjs';

export const TIME_ZONE = 'America/Chicago'; // a new day starts at midnight here
export const store = () => getStore({ name: 'smart-4u', consistency: 'strong' });

export const today = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const monthBefore = m => { const [y, n] = m.split('-').map(Number); return n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}`; };
export const originalPrices = () => DEFAULT_PRICES.map(p => ({ ...p }));

// Changes a JSON entry only if nobody else changed it in the meantime, and tries again if they did.
export async function change(key, empty, edit) {
  const s = store();
  for (let i = 0; i < 12; i++) {
    const now = await s.getWithMetadata(key, { type: 'json' });
    const next = edit(now ? now.data : empty());
    const { modified } = await s.setJSON(key, next, now ? { onlyIfMatch: now.etag } : { onlyIfNew: true });
    if (modified) return next;
    await new Promise(r => setTimeout(r, 40 + Math.random() * 120 * (i + 1)));
  }
  throw new Error('BUSY');
}

const freshSettings = () => ({ rev: 0, prices: originalPrices(), inhouse: [] });
export const settings = async () => (await store().get('settings', { type: 'json' })) || freshSettings();
export const changeSettings = edit => change('settings', freshSettings, s => { edit(s); s.rev += 1; return s; });

const indexKey = month => 'index/' + month;
export const runsIn = async month => (await store().get(indexKey(month), { type: 'json' })) || [];
export const changeRuns = (month, edit) => change(indexKey(month), () => [], edit);
export async function months() {
  const { blobs } = await store().list({ prefix: 'index/' });
  return blobs.map(b => b.key.slice(6)).sort().reverse();
}
export async function latestRun() {
  const m = today().slice(0, 7);
  return (await runsIn(m)).at(-1) || (await runsIn(monthBefore(m))).at(-1) || null;
}

// Each saved update keeps the costs and in-house list it was made with. While it is still
// today's latest update those follow the current settings. After that they stop changing.
export async function syncSnapshot(current) {
  const last = await latestRun();
  if (last && last.day === today()) await store().setJSON('snap/' + last.id, { prices: current.prices, inhouse: current.inhouse });
}
