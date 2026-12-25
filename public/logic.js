// The rules from the Excel template and the PPP check. No page code in here.
(function () {
  'use strict';
  const C = window.CONFIG;
  const key = v => String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim().toUpperCase();
  const num = v => {
    if (typeof v === 'number') return v;
    let s = String(v === null || v === undefined ? '' : v).replace(/[$,\s]/g, '');
    if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1);
    const n = parseFloat(s);
    return isFinite(n) ? n : 0;
  };
  const cents = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const proper = s => String(s).toLowerCase().replace(/(^|[^a-z])([a-z])/g, (m, a, b) => a + b.toUpperCase()).trim();
  // "R1234567890123456", "r1234567890123456" and "1234567890123456" are the same receipt.
  const receiptKey = v => key(v).replace(/[^A-Z0-9]/g, '').replace(/^R(?=\d)/, '');

  const NEEDED = ['Receipt #', 'Location Name', 'Created By Username', 'SKU', 'Product Name', 'Quantity', 'Net Profit', 'Net Sales', 'Product Type'];

  function parseDate(v) {
    if (typeof v === 'number' && v > 20000) { // Excel serial date
      const d = new Date(Math.round((v - 25569) * 86400000));
      return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
    let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v || ''));
    if (m) return new Date(+m[3], m[1] - 1, +m[2]);
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
    return m ? new Date(+m[1], m[2] - 1, +m[3]) : null;
  }

  function readPdr(sheets) {
    let best = null;
    for (const s of sheets) {
      for (let i = 0; i < Math.min(s.rows.length, 25); i++) {
        const heads = Array.from(s.rows[i], key);
        if (heads.includes('RECEIPT #') && heads.includes('PRODUCT NAME')) {
          if (!best || s.rows.length > best.sheet.rows.length) best = { sheet: s, at: i, heads };
          break;
        }
      }
    }
    if (!best) throw new Error('NO_HEADER');
    const col = n => best.heads.indexOf(key(n));
    const missing = NEEDED.filter(n => col(n) < 0);
    if (missing.length) { const e = new Error('MISSING_COLUMNS'); e.columns = missing; throw e; }
    const at = {}; NEEDED.concat('Related Receipt #', 'Date Created').forEach(n => { at[n] = col(n); });
    const rows = [];
    for (let i = best.at + 1; i < best.sheet.rows.length; i++) {
      const r = best.sheet.rows[i], g = n => r[at[n]];
      if (!key(g('Receipt #')) || key(g('Receipt #')) === 'TOTAL' || !key(g('Product Name'))) continue;
      const loc = String(g('Location Name') || '').trim(), id = /^\d+/.exec(loc);
      rows.push({
        receipt: String(g('Receipt #')).trim(), rkey: receiptKey(g('Receipt #')), related: receiptKey(g('Related Receipt #')),
        store: id ? +id[0] : null, location: loc,
        employee: key(g('Created By Username')) || 'NO USERNAME',
        date: at['Date Created'] < 0 ? null : parseDate(g('Date Created')),
        sku: String(g('SKU') === null || g('SKU') === undefined ? '' : g('SKU')).trim(),
        product: String(g('Product Name')).replace(/\s+/g, ' ').trim(), pkey: key(g('Product Name')), type: key(g('Product Type')),
        qty: num(g('Quantity')), profit: num(g('Net Profit')), sales: num(g('Net Sales'))
      });
    }
    if (!rows.length) throw new Error('NO_ROWS');
    // The report prints its run time above the header, e.g. "Date: 24-Dec-2026 06:58 PM".
    let runAt = '';
    for (let i = 0; i < best.at; i++) for (const c of best.sheet.rows[i]) {
      const m = /(\d{1,2}-[A-Za-z]{3}-\d{4})\s+(\d{1,2}:\d{2}\s*[AP]M)/i.exec(c || '');
      if (m) runAt = m[2].replace(/^0/, '');
    }
    const days = rows.map(r => r.date).filter(Boolean).map(Number);
    return {
      rows, runAt,
      from: days.length ? new Date(days.reduce((a, b) => Math.min(a, b))) : null,
      to: days.length ? new Date(days.reduce((a, b) => Math.max(a, b))) : null
    };
  }

  // What is saved for an update. Customer names and phone numbers are never part of it.
  const ymd = d => !d ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const packPdr = p => ({
    file: p.file, runAt: p.runAt, from: ymd(p.from), to: ymd(p.to),
    rows: p.rows.map(r => [r.receipt, r.related, r.store, r.location, r.employee, r.sku, r.product, r.type, r.qty, r.profit, r.sales])
  });
  const unpackPdr = p => ({
    file: p.file, runAt: p.runAt, from: parseDate(p.from), to: parseDate(p.to),
    rows: p.rows.map(([receipt, related, store, location, employee, sku, product, type, qty, profit, sales]) =>
      ({ receipt, rkey: receiptKey(receipt), related, store, location, employee, sku, product, pkey: key(product), type, qty, profit, sales }))
  });

  const METRICS = ['acts', 'upgs', 'byod', 'box', 'accSales', 'actFeeQty', 'actFeeAmt', 'upgFeeQty', 'upgFeeAmt', 'accQty', 'accProfit', 'billPay', 'abp', 'bread', 'ppp', 'internet'];
  const blank = () => Object.fromEntries(METRICS.map(m => [m, 0]));
  const add = (a, b) => { METRICS.forEach(m => { a[m] = cents(a[m] + b[m]); }); return a; };

  function measure(rows, actFeeByReceipt) {
    const t = blank();
    for (const r of rows) {
      const p = r.pkey;
      if (p === 'NEW ACTIVATION' || p === 'ADD A LINE ACTIVATION' || p === 'PORTED ACTIVATION') t.acts += r.qty;
      else if (p === 'DEVICE UPGRADE') t.upgs += r.qty;
      else if (p === 'ACTIVATION FEE') { t.actFeeQty += r.qty; t.actFeeAmt += r.sales; }
      else if (p === 'UPGRADE DEVICE FEE') { t.upgFeeQty += r.qty; t.upgFeeAmt += r.sales; }
      else if (p === 'CRICKET BILL PAYMENT') t.billPay += r.qty;
      else if (p.startsWith('AUTO PAY ENROLLMENT')) t.abp += r.qty;
      else if (p === 'BREAD FINANCIAL') t.bread += r.qty;
      else if (p === 'PROGRESSIVE LEASE VENDOR REBATE') t.ppp += r.qty;
      else if (p === key(C.internetProduct)) t.internet += r.qty;
      if (r.type === 'ACCESSORY') { t.accQty += r.qty; t.accSales += r.sales; t.accProfit += r.profit; }
      // A BYOD device counts only when its receipt also has an activation fee.
      if (key(r.sku) === 'DEFBYOD' && (actFeeByReceipt.get(r.rkey) || 0) >= 1) t.byod += r.qty;
    }
    t.acts -= t.internet;
    t.box = t.acts + t.upgs;
    METRICS.forEach(m => { t[m] = cents(t[m]); });
    return t;
  }

  const groupBy = (rows, f) => {
    const m = new Map();
    rows.forEach(r => { const k = f(r); if (m.has(k)) m.get(k).push(r); else m.set(k, [r]); });
    return m;
  };

  function storeName(id, location) {
    for (const d of C.districts) for (const s of d.stores) if (s[0] === id) return s[1];
    return location || 'No location';
  }

  function salesUpdate(rows) {
    const fees = new Map();
    rows.forEach(r => { if (r.pkey === 'ACTIVATION FEE') fees.set(r.rkey, (fees.get(r.rkey) || 0) + r.qty); });
    const byStore = groupBy(rows, r => r.store === null ? r.location : r.store), known = new Set();
    const districts = C.districts.map(d => {
      const stores = d.stores.map(([id, name]) => { known.add(id); return { id, name, m: measure(byStore.get(id) || [], fees) }; });
      return { name: d.name, stores, total: stores.reduce((t, s) => add(t, s.m), blank()) };
    });
    const extra = [...byStore.keys()].filter(k => !known.has(k)).sort();
    if (extra.length) {
      const stores = extra.map(k => {
        const loc = byStore.get(k)[0].location;
        return { id: typeof k === 'number' ? k : '', name: loc.replace(/^\d+\s*:\s*/, '') || 'No location', m: measure(byStore.get(k), fees) };
      });
      districts.push({ name: 'Other stores', stores, total: stores.reduce((t, s) => add(t, s.m), blank()), unlisted: true });
    }
    const employees = [...groupBy(rows, r => r.employee)].map(([name, rs]) => ({ name: proper(name), m: measure(rs, fees) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      districts, employees,
      storeTotal: districts.reduce((t, d) => add(t, d.total), blank()),
      employeeTotal: employees.reduce((t, e) => add(t, e.m), blank())
    };
  }

  function pppCheck(rows, prices) {
    const cost = new Map(prices.filter(p => typeof p.cost === 'number').map(p => [key(p.sku), p.cost]));
    const labels = new Map(Object.entries(C.pppProducts).map(([k, v]) => [key(k), v]));
    const returned = new Set(rows.filter(r => r.related && r.qty < 0).map(r => r.related));
    const out = [];
    for (const [rkey, rs] of groupBy(rows, r => r.rkey)) {
      const fin = rs.filter(r => labels.has(r.pkey));
      if (!fin.length || fin.reduce((s, r) => s + r.qty, 0) <= 0) continue;
      const items = rs.filter(r => r.type === 'ACCESSORY').map(r => {
        const c = cost.get(key(r.sku)), has = c !== undefined;
        return { sku: r.sku, name: r.product, qty: r.qty, sales: r.sales, cost: has ? cents(c * r.qty) : null, profit: has ? cents(r.sales - c * r.qty) : null };
      });
      const missing = items.filter(i => i.cost === null);
      const sales = cents(items.reduce((s, i) => s + i.sales, 0)), totalCost = cents(items.reduce((s, i) => s + (i.cost || 0), 0));
      const profit = cents(sales - totalCost);
      out.push({
        rkey, receipt: rs[0].receipt, employee: proper(rs[0].employee), store: storeName(rs[0].store, rs[0].location),
        financing: [...new Set(fin.map(r => labels.get(r.pkey)))].join(' + '), items, missing, sales, cost: totalCost, profit,
        returned: returned.has(rkey),
        status: missing.length ? 'missing' : profit >= C.pppMinimumProfit ? 'winner' : 'below'
      });
    }
    const rank = { winner: 0, missing: 1, below: 2 };
    return out.sort((a, b) => rank[a.status] - rank[b.status] || b.profit - a.profit);
  }

  window.Logic = { key, num, cents, receiptKey, readPdr, packPdr, unpackPdr, parseDate, salesUpdate, pppCheck, storeName, METRICS };
})();
