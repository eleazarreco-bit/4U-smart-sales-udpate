(function () {
  'use strict';
  const $ = id => document.getElementById(id), L = window.Logic;
  const min = window.CONFIG.pppMinimumProfit;
  const money = n => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many || one + 's'}`;
  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => { if (k in e) e[k] = v; else e.setAttribute(k, v); });
    e.append(...kids.filter(k => k !== null && k !== undefined));
    return e;
  }
  const notice = msg => { $('notice').textContent = msg || ''; $('notice').hidden = !msg; if (msg) $('notice').scrollIntoView({ block: 'nearest' }); };

  /* ---------- talking to the server ---------- */
  const SAY = {
    GONE: 'Someone else already removed this. The page has been refreshed.', EXISTS: 'That SKU is already on the price sheet.',
    BUSY: 'Several people are saving at once. Try again in a moment.', BAD_FILE: 'The PDR could not be saved. Try the upload again.',
    BAD_PRICE: 'Enter prices as numbers, like 5.50.', TOO_BIG: 'This PDR is too large to save. Export fewer days and upload it again.',
    OFFLINE: 'No connection to the server. Check the internet and try again.', NO_SERVER: 'The server part of this site is not running. In Netlify, check that the deploy includes the functions "login" and "data".'
  };
  const said = e => SAY[e.message] || 'The server could not finish that. Try again in a moment.';
  async function api(path, options) {
    let res;
    const { json, ...o } = options || {};
    o.headers = { 'x-smart-4u': '1', ...(json ? { 'content-type': 'application/json' } : {}) };
    if (json) o.body = JSON.stringify(json);
    try { res = await fetch('/api/' + path, o); } catch (e) { throw new Error('OFFLINE'); }
    const type = res.headers.get('content-type') || '';
    if (res.status === 413) throw new Error('TOO_BIG');
    if (type.includes('octet-stream')) return res.arrayBuffer();
    if (!type.includes('json')) throw new Error(res.status === 429 ? 'SLOW_DOWN' : res.status === 404 || res.ok ? 'NO_SERVER' : 'SERVER');
    const body = await res.json();
    if (res.status === 401 && body.error === 'SIGN_IN') { signedOut(); throw new Error('SIGN_IN'); }
    if (!res.ok) throw new Error(body.error);
    return body;
  }
  const squeeze = (data, how) => new Response(new Blob([data]).stream().pipeThrough(how));
  const gzip = t => squeeze(t, new CompressionStream('gzip')).arrayBuffer();
  const gunzip = b => squeeze(b, new DecompressionStream('gzip')).json();

  let prices = [], inhouse = [], rev = -1, day = '';   // shared settings
  let today = null, past = null;                       // { meta, pdr }, and for past also prices and inhouse
  let pdr = null, latest = null, pics = {}, run = 0;

  function useSettings(s) {
    if (s.rev < rev) return;
    prices = s.prices; inhouse = s.inhouse; rev = s.rev;
    if (!$('price-rows').contains(document.activeElement)) drawPrices();
  }
  // Sends one change. Everyone else picks it up within half a minute.
  async function saveSetting(change) {
    const r = await api('data/settings', { method: 'POST', json: change });
    useSettings(r.settings);
    render();
  }

  /* ---------- sign in ---------- */
  function signedOut() {
    $('app').hidden = true; $('login').hidden = false; $('login-pass').value = '';
    today = past = pdr = latest = null; prices = []; inhouse = []; rev = -1;
    $('login-user').focus();
  }
  $('login-form').onsubmit = async e => {
    e.preventDefault();
    $('login-msg').textContent = '';
    try {
      await api('login', { method: 'POST', json: { user: $('login-user').value, password: $('login-pass').value } });
      $('login-pass').value = '';
      await start();
    } catch (err) {
      $('login-msg').textContent = err.message === 'WRONG_LOGIN' ? 'The username or password is wrong.'
        : err.message === 'SLOW_DOWN' ? 'Too many tries. Wait a minute, then sign in again.' : said(err);
    }
  };
  $('logout').onclick = async () => { try { await api('data/logout', { method: 'POST' }); signedOut(); } catch (e) { notice(said(e)); } };

  /* ---------- keep up with the server ---------- */
  const openRun = async id => L.unpackPdr(await gunzip(await api('data/run?id=' + id)));
  let queue = Promise.resolve(); // one refresh at a time, so an old answer never replaces a newer one
  function refresh() { return (queue = queue.catch(() => {}).then(readState)); }
  async function readState() {
    const s = await api('data/state?rev=' + rev);
    const changed = !!s.settings || s.day !== day || (s.latest && s.latest.id) !== (latest && latest.id);
    if (s.settings) useSettings(s.settings);
    day = s.day; latest = s.latest;
    const now = latest && latest.day === day ? latest : null;
    if (!now) today = null;
    else if (!today || today.meta.id !== now.id) today = { meta: now, pdr: await openRun(now.id) };
    if (changed) render();
  }
  const quietly = () => { if (!document.hidden && !$('app').hidden) refresh().catch(() => {}); };
  setInterval(quietly, 30000);
  document.addEventListener('visibilitychange', quietly);

  // The first version kept these in the browser. Move them to the shared list once.
  async function bringOldData() {
    const take = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
    const drop = k => { try { localStorage.removeItem(k); } catch (e) { /* storage is blocked */ } };
    const p = take('s4u.prices'), r = take('s4u.inhouse');
    if (Array.isArray(p) && p.length && rev === 0) await saveSetting({ op: 'price.replace', items: p });
    drop('s4u.prices');
    if (Array.isArray(r) && r.length) await saveSetting({ op: 'inhouse.add', receipts: r });
    drop('s4u.inhouse');
  }
  async function start() {
    await refresh();
    $('login').hidden = true; $('app').hidden = false;
    render();
    bringOldData().catch(e => console.error(e));
  }

  /* ---------- tabs ---------- */
  const tabs = ['update', 'history', 'prices'];
  function show(name) {
    tabs.forEach(t => {
      const on = t === name;
      $('tab-' + t).setAttribute('aria-selected', on); $('tab-' + t).tabIndex = on ? 0 : -1; $('view-' + t).hidden = !on;
    });
    notice('');
    if (name === 'history') drawHistory();
  }
  tabs.forEach((t, i) => {
    $('tab-' + t).onclick = () => show(t);
    $('tab-' + t).onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const o = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; show(o); $('tab-' + o).focus(); } };
  });

  /* ---------- reading files ---------- */
  function explain(e, what) {
    if (e.message === 'OLD_XLS') return `This is an older .xls file. Open it in Excel, save it as .xlsx, then upload it again.`;
    if (e.message === 'NOT_XLSX') return `This file could not be read as an Excel workbook. Upload ${what} as .xlsx.`;
    if (e.message === 'OLD_BROWSER') return 'This browser is too old to open Excel files. Update it, or use the current Chrome, Edge, Safari or Firefox.';
    if (e.message === 'NO_HEADER') return 'No "Receipt #" and "Product Name" columns were found. Upload the Sales By Product report.';
    if (e.message === 'MISSING_COLUMNS') return `The report is missing ${e.columns.length === 1 ? 'this column' : 'these columns'}: ${e.columns.join(', ')}. Export it again with all columns.`;
    if (e.message === 'NO_ROWS') return 'The report has headers but no sales rows. Check the dates you exported.';
    return `The file could not be read. Check that it opens in Excel, then upload ${what} again.`;
  }
  async function loadPdr(file) {
    if (!file) return;
    notice('');
    try {
      const next = L.readPdr(await window.Sheets.read(file));
      next.file = file.name;
      $('upload-label').textContent = 'Saving';
      const body = await gzip(JSON.stringify(L.packPdr(next)));
      if (body.byteLength > 4.4e6) throw new Error('TOO_BIG');
      await api('data/run', { method: 'POST', body });
      past = null;
      await refresh();
    } catch (e) { console.error(e); notice(SAY[e.message] || (e.message === 'SERVER' ? said(e) : explain(e, 'the PDR'))); }
    render();
  }
  $('pdr').onchange = async e => { const f = e.target.files[0]; await loadPdr(f); e.target.value = ''; };
  const drop = $('drop');
  ['dragover', 'drop'].forEach(t => window.addEventListener(t, e => e.preventDefault()));
  drop.addEventListener('dragover', () => drop.classList.add('over'));
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { drop.classList.remove('over'); loadPdr(e.dataTransfer.files[0]); });

  /* ---------- sales update ---------- */
  const nice = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const period = () => !pdr.from ? '' : +pdr.from === +pdr.to ? nice(pdr.to) : `${nice(pdr.from)} to ${nice(pdr.to)}`;
  const stamp = () => [period(), pdr.runAt].filter(Boolean).join(', ');
  const COLS = [
    ['acts', 'Acts', { strong: true }], ['upgs', 'Upgs', { strong: true }], ['byod', 'BYOD', { strong: true }], ['box', 'Total Box\nSales', { strong: true }],
    ['accSales', 'Acc\nSales', { strong: true, money: true }], ['actFeeQty', 'Act Fee\nQty'], ['actFeeAmt', 'Act Fee\nAmt', { money: true }],
    ['upgFeeQty', 'UPG Fee\nQty'], ['upgFeeAmt', 'UPG Fee\nAmt', { money: true }], ['accQty', 'Acc\nQty'], ['accProfit', 'Acc Net\nProfit', { money: true }],
    ['billPay', 'Bill\nPay'], ['abp', 'ABP'], ['bread', 'Bread\nPay'], ['ppp', 'PPP'], ['internet', 'Cricket\ninternet', { accent: true }]
  ];
  const metricCols = COLS.map(([, head, o]) => ({ head, min: 56, ...o }));
  function line(style, lead, m, extra) {
    return {
      style, ...extra,
      cells: [...lead, ...COLS.map(([k, , o]) => o && o.money ? money(m[k]) : String(m[k]))],
      neg: [...lead.map(() => false), ...COLS.map(([k]) => m[k] < 0)],
      hot: [...lead.map(() => false), ...COLS.map(([k]) => k === 'internet' && m[k] > 0)]
    };
  }
  function storePicture(u) {
    const rows = [];
    u.districts.forEach(d => {
      d.stores.forEach(s => rows.push(line('row', [String(s.id), s.name], s.m)));
      rows.push(line('total', [d.name + ' total', ''], d.total, { span: true }));
    });
    rows.push(line('grand', ['All stores', ''], u.storeTotal, { span: true }));
    return window.Picture.table({ title: 'Sales update', subtitle: stamp(), rows, columns: [{ head: 'Loc id', strong: true }, { head: 'Store name', align: 'left', strong: true, min: 130 }, ...metricCols] });
  }
  function employeePicture(u) {
    return window.Picture.table({
      title: 'Sales update by employee', subtitle: stamp(),
      columns: [{ head: 'Employee name', align: 'left', strong: true }, ...metricCols],
      rows: [...u.employees.map(e => line('row', [e.name], e.m)), line('grand', ['Total'], u.employeeTotal)]
    });
  }
  function pppPicture(winners) {
    return window.Picture.table({
      title: 'PPP winners list', subtitle: stamp(), size: 18,
      columns: [{ head: 'Employee', align: 'left', strong: true }, { head: 'Store', align: 'left' }, { head: 'Receipt #', align: 'left' }, { head: 'Paid with', align: 'left' }, { head: 'Acc sales', align: 'right' }, { head: 'Acc profit', align: 'right', strong: true }],
      rows: winners.map(w => ({ style: 'row', cells: [w.employee, w.store, w.receipt, w.financing, money(w.sales), money(w.profit)] }))
    });
  }

  /* ---------- pictures: show, download, copy ---------- */
  const names = { store: 'Sales update - stores', employee: 'Sales update - employees', ppp: 'PPP winners list' };
  const toBlob = c => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('PICTURE')), 'image/png'));
  function saveBlob(blob, name) {
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  document.querySelectorAll('[data-pic]').forEach(box => {
    const k = box.dataset.pic;
    const copy = el('button', { className: 'btn', type: 'button', textContent: 'Copy picture' });
    copy.onclick = async () => {
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': pics[k].blob })]); copy.textContent = 'Copied'; }
      catch (e) { copy.textContent = 'Copy blocked, use Download'; }
      setTimeout(() => { copy.textContent = 'Copy picture'; }, 2500);
    };
    const down = el('button', { className: 'btn primary', type: 'button', textContent: 'Download picture' });
    down.onclick = () => {
      const d = pdr.to, iso = d ? ` ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
      saveBlob(pics[k].blob, names[k] + iso + '.png');
    };
    box.append(copy, down);
  });
  async function setPicture(k, canvas, alt, id) {
    const blob = await toBlob(canvas);
    if (id !== run) return;
    if (pics[k]) URL.revokeObjectURL(pics[k].url);
    pics[k] = { blob, url: URL.createObjectURL(blob) };
    const img = $('img-' + k);
    img.src = pics[k].url; img.alt = alt;
    if (k === 'ppp') img.style.width = canvas.width / 2 + 'px';
  }

  /* ---------- PPP list ---------- */
  function pppRow(p, wasOpen) {
    const label = { winner: 'Winner', missing: 'Cost missing', below: `${money(L.cents(min - p.profit))} short` }[p.status];
    const body = el('tbody');
    p.items.forEach(i => {
      const row = el('tr', null, el('td', { textContent: i.sku }), el('td', { textContent: i.name }), el('td', { className: 'n', textContent: i.qty }), el('td', { className: 'n', textContent: money(i.sales) }));
      if (i.cost === null && past) row.append(el('td', { className: 'n', textContent: 'No cost' }), el('td'));
      else if (i.cost === null) {
        const b = el('button', { className: 'link', type: 'button', textContent: 'Add cost' });
        b.onclick = () => addCostFor(i);
        row.append(el('td', { className: 'n' }, b), el('td', { className: 'n', textContent: '' }));
      } else row.append(el('td', { className: 'n', textContent: money(i.cost) }), el('td', { className: 'n', textContent: money(i.profit) }));
      body.append(row);
    });
    const heads = ['SKU', 'Accessory', 'Qty', 'Net sales (PDR)', 'Cost (price sheet)', 'Profit'];
    const done = !p.missing.length;
    const table = el('table', null,
      el('thead', null, el('tr', null, ...heads.map((h, i) => el('th', { scope: 'col', className: i > 1 ? 'n' : '', textContent: h })))), body,
      el('tfoot', null, el('tr', null, el('td', { colSpan: 3, textContent: 'Total' }), el('td', { className: 'n', textContent: money(p.sales) }), el('td', { className: 'n', textContent: done ? money(p.cost) : '' }), el('td', { className: 'n', textContent: done ? money(p.profit) : '' }))));
    return el('details', { open: wasOpen, 'data-receipt': p.rkey },
      el('summary', null, el('b', { textContent: p.employee }), el('span', { textContent: p.store }), el('span', { textContent: p.receipt }), el('span', { textContent: p.financing }),
        el('b', { className: 'n', textContent: done ? money(p.profit) : '' }), el('span', { className: 'tag ' + p.status, textContent: label })),
      el('div', { className: 'break' },
        done ? null : el('p', { className: 'note', textContent: `${plural(p.missing.length, 'accessory has', 'accessories have')} no cost in the ACC price sheet, so the profit cannot be worked out yet.` }),
        p.returned ? el('p', { className: 'note', textContent: 'A return in this PDR is linked to this receipt. Check it before you pay the win.' }) : null,
        p.items.length ? el('div', { className: 'scroll' }, table) : el('p', { textContent: 'No accessories were sold on this receipt.' })));
  }
  function addCostFor(item) {
    show('prices');
    const found = prices.find(p => L.key(p.sku) === L.key(item.sku));
    $('price-search').value = found ? found.sku : '';
    drawPrices();
    if (found) { const f = $('price-rows').querySelector('input'); if (f) f.focus(); return; }
    $('add-sku').value = item.sku; $('add-name').value = item.name; $('add-cost').value = ''; $('add-price').value = '';
    $('add-cost').focus();
  }

  /* ---------- draw everything that depends on the PDR ---------- */
  const clock = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
  const dayName = d => L.parseDate(d).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
  async function render() {
    const id = ++run, view = past || today;
    pdr = view && view.pdr;
    drawInhouse();
    $('past').hidden = !past; drop.hidden = !!past; $('inhouse').hidden = !!past;
    $('results').hidden = !pdr;
    drop.classList.toggle('done', !!pdr);
    $('upload-label').textContent = pdr ? 'Upload another PDR' : 'Choose PDR file';
    if (!pdr) {
      $('upload-title').textContent = "Upload today's PDR";
      $('upload-detail').textContent = 'Choose the Sales By Product report (.xlsx), or drop it here. Everyone signed in will see the update.' + (latest ? ` The last one, from ${dayName(latest.day)}, is in History.` : '');
      return;
    }
    const usePrices = past ? past.prices : prices, useInhouse = past ? past.inhouse : inhouse;
    const skip = new Set(useInhouse.map(L.receiptKey));
    const rows = pdr.rows.filter(r => !skip.has(r.rkey));
    const u = L.salesUpdate(rows), ppp = L.pppCheck(rows, usePrices), winners = ppp.filter(p => p.status === 'winner'), missing = ppp.filter(p => p.status === 'missing');

    const saved = view.meta;
    $('upload-title').textContent = pdr.file;
    $('upload-detail').textContent = `${stamp()}. ${plural(new Set(rows.map(r => r.rkey)).size, 'receipt')} counted. Saved at ${clock(saved.at)}.`;
    if (past) $('past-text').textContent = `Saved update from ${dayName(saved.day)}, ${clock(saved.at)}. File: ${saved.file}.` + (useInhouse.length ? ` ${plural(pdr.rows.reduce((t, r) => skip.has(r.rkey) ? t.add(r.rkey) : t, new Set()).size, 'in-house receipt')} left out.` : '');

    const other = u.districts.find(d => d.unlisted), off = L.METRICS.filter(m => u.storeTotal[m] !== u.employeeTotal[m]);
    const c = $('checks');
    c.classList.toggle('warn', !!(other || off.length));
    c.textContent = off.length ? 'Store totals and employee totals do not match. Check the PDR for changed rows.'
      : other ? `This PDR has sales from a store that is not on your list: ${other.stores.map(s => s.id + ' ' + s.name).join(', ')}. It is shown under Other stores.`
      : 'Store totals and employee totals match.';

    const list = $('ppp-list'), open = new Set([...list.querySelectorAll('details[open]')].map(d => d.dataset.receipt));
    list.replaceChildren(...ppp.map(p => pppRow(p, open.has(p.rkey))));
    $('ppp-summary').textContent = !ppp.length ? 'This PDR has no Bread Financial or Progressive Lease transactions.'
      : `${plural(winners.length, 'winner')} from ${plural(ppp.length, 'PPP transaction')}. A win needs ${money(min)} or more in accessory profit, using net sales from the PDR and cost from the ACC price sheet. Select a transaction to see its accessories.`
        + (missing.length ? ` ${plural(missing.length, 'transaction has', 'transactions have')} an accessory with no cost and cannot be decided yet.` : '');
    $('pic-ppp').hidden = !winners.length;
    document.querySelector('[data-pic="ppp"]').hidden = !winners.length;

    await window.Picture.ready();
    if (id !== run) return;
    const t = u.storeTotal;
    const said = `${stamp()}: ${t.acts} activations, ${t.upgs} upgrades, ${money(t.accSales)} accessory sales.`;
    try {
      await Promise.all([
        setPicture('store', storePicture(u), 'Store wise sales update, ' + said, id),
        setPicture('employee', employeePicture(u), 'Employee wise sales update, ' + said, id),
        winners.length ? setPicture('ppp', pppPicture(winners), 'PPP winners: ' + winners.map(w => `${w.employee} ${money(w.profit)}`).join(', '), id) : null
      ]);
    } catch (e) { console.error(e); notice('The pictures could not be made in this browser. Try the current Chrome or Edge.'); }
  }

  /* ---------- in-house receipts ---------- */
  function drawInhouse() {
    const byKey = new Map();
    if (pdr) pdr.rows.forEach(r => { if (!byKey.has(r.rkey)) byKey.set(r.rkey, r); });
    const found = n => byKey.get(L.receiptKey(n));
    const list = [...inhouse].reverse().sort((a, b) => !!found(b) - !!found(a));
    $('inhouse-list').replaceChildren(...list.map(n => {
      const hit = found(n);
      const b = el('button', { className: 'link remove', type: 'button', textContent: 'Remove', 'aria-label': 'Remove receipt ' + n });
      b.onclick = () => changeInhouse({ op: 'inhouse.remove', receipts: [n] }, `Removed ${n}.`);
      return el('li', { className: hit ? 'on' : '' }, el('span', { textContent: n }), el('span', { textContent: !pdr ? '' : hit ? `Ignored, ${L.storeName(hit.store, hit.location)}` : "Not in today's PDR" }), b);
    }));
    $('inhouse-clear').hidden = inhouse.length < 2;
  }
  async function changeInhouse(change, msg) {
    try { await saveSetting(change); $('inhouse-msg').textContent = msg; return true; }
    catch (e) { $('inhouse-msg').textContent = said(e); return false; }
  }
  $('inhouse-form').onsubmit = async e => {
    e.preventDefault();
    const words = $('inhouse-input').value.split(/[\s,;]+/).filter(Boolean), have = new Set(inhouse.map(L.receiptKey)), bad = [], add = [];
    words.forEach(w => {
      const k = L.receiptKey(w);
      if (!/\d{6,}/.test(k)) bad.push(w);
      else if (!have.has(k)) { have.add(k); add.push(/^\d/.test(w) ? 'R' + w : w.toUpperCase()); }
    });
    const msg = !words.length ? 'Enter at least one receipt #.' : bad.length ? `Not a receipt #: ${bad.join(', ')}` : add.length ? `${plural(add.length, 'receipt')} added.` : 'Already on the list.';
    if (add.length ? await changeInhouse({ op: 'inhouse.add', receipts: add }, msg) : ($('inhouse-msg').textContent = msg)) $('inhouse-input').value = bad.join(' ');
  };
  $('inhouse-input').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('inhouse-form').requestSubmit(); } };
  $('inhouse-clear').onclick = () => { if (confirm('Remove all in-house receipts from the list, for everyone?')) changeInhouse({ op: 'inhouse.remove', receipts: inhouse }, 'List cleared.'); };

  /* ---------- history ---------- */
  async function drawHistory(month) {
    const box = $('history-list');
    if (!box.children.length) box.replaceChildren(el('p', { textContent: 'Loading saved updates.' }));
    let h;
    try { h = await api('data/runs?month=' + (month || $('history-month').value)); }
    catch (e) { if (e.message !== 'SIGN_IN') notice(said(e)); return; }
    $('history-month').replaceChildren(...h.months.map(m => el('option', { value: m, selected: m === h.month, textContent: L.parseDate(m + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) })));
    const days = new Map();
    h.runs.forEach(r => days.set(r.day, [...(days.get(r.day) || []), r]));
    box.replaceChildren(...[...days].flatMap(([d, runs]) => [el('h3', { textContent: dayName(d) }), el('ul', null, ...runs.map(historyRow))]));
    if (!h.runs.length) box.replaceChildren(el('p', { textContent: 'No updates saved in this month. Upload a PDR on the Sales update tab to save one.' }));
  }
  function historyRow(r) {
    const span = !r.from ? '' : r.from === r.to ? nice(L.parseDate(r.to)) : `${nice(L.parseDate(r.from))} to ${nice(L.parseDate(r.to))}`;
    const open = el('button', { className: 'btn', type: 'button', textContent: 'Open', 'aria-label': `Open update from ${clock(r.at)}` });
    open.onclick = async () => {
      open.disabled = true;
      try {
        if (today && today.meta.id === r.id) past = null;
        else {
          const [p, snap] = await Promise.all([openRun(r.id), api('data/snap?id=' + r.id)]);
          past = { meta: r, pdr: p, prices: snap.prices, inhouse: snap.inhouse };
        }
        show('update'); render(); window.scrollTo(0, 0);
      } catch (e) { notice(said(e)); drawHistory(); }
      open.disabled = false;
    };
    const del = el('button', { className: 'link remove', type: 'button', textContent: 'Delete', 'aria-label': `Delete update from ${clock(r.at)}` });
    del.onclick = async () => {
      if (!confirm(`Delete the update saved ${dayName(r.day)} at ${clock(r.at)}? This removes it for everyone and cannot be undone.`)) return;
      try { await api('data/run?id=' + r.id, { method: 'DELETE' }); if (past && past.meta.id === r.id) { past = null; render(); } await refresh(); drawHistory(); }
      catch (e) { notice(said(e)); }
    };
    return el('li', null, el('b', { textContent: clock(r.at) }), el('span', { textContent: r.file }),
      el('span', { className: 'soft', textContent: `${[span, r.runAt].filter(Boolean).join(', ')}. ${plural(r.receipts, 'receipt')}.` }), el('div', { className: 'actions' }, open, del));
  }
  $('history-month').onchange = e => drawHistory(e.target.value);
  $('past-back').onclick = () => { past = null; render(); };

  /* ---------- price sheet ---------- */
  function amount(text) { // null when empty, undefined when not a price
    const s = text.replace(/[$,\s]/g, '');
    if (!s) return null;
    return /^(\d+\.?\d*|\.\d+)$/.test(s) ? L.cents(parseFloat(s)) : undefined;
  }
  async function savePrices(change, msg) {
    try { await saveSetting(change); $('price-msg').textContent = msg; return true; }
    catch (e) { $('price-msg').textContent = said(e); refresh().then(drawPrices).catch(() => {}); return false; }
  }
  const shown = v => typeof v === 'number' ? v.toFixed(2) : '';
  function drawPrices() {
    const q = L.key($('price-search').value);
    const list = prices.filter(p => !q || L.key(p.sku + ' ' + p.name).includes(q));
    $('price-rows').replaceChildren(...list.map(p => {
      const field = (k, label) => {
        const i = el('input', { value: shown(p[k]), inputMode: 'decimal', autocomplete: 'off', 'aria-label': `${label} for ${p.sku}` });
        i.onchange = async () => {
          const v = amount(i.value);
          i.setAttribute('aria-invalid', v === undefined);
          if (v === undefined) { $('price-msg').textContent = `Enter ${p.sku} as a number, like 5.50.`; return; }
          i.value = shown(v);
          await savePrices({ op: 'price.set', sku: p.sku, field: k, value: v }, `Saved ${label.toLowerCase()} for ${p.sku}.`);
        };
        i.onkeydown = e => { if (e.key === 'Enter') i.blur(); };
        return el('td', { className: 'n' }, i);
      };
      const b = el('button', { className: 'link remove', type: 'button', textContent: 'Remove', 'aria-label': 'Remove ' + p.sku });
      b.onclick = () => { if (confirm(`Remove ${p.sku} from the price sheet?`)) savePrices({ op: 'price.remove', sku: p.sku }, `Removed ${p.sku}.`).then(drawPrices); };
      return el('tr', null, el('td', { textContent: p.sku }), el('td', { className: 'name', textContent: p.name }), field('cost', 'Cost'), field('price', 'Selling price'), el('td', null, b));
    }));
    if (!list.length) $('price-rows').append(el('tr', null, el('td', { colSpan: 5, textContent: 'No items match. Clear the search, or add the item above.' })));
  }
  $('price-search').oninput = drawPrices;
  $('price-add').onsubmit = async e => {
    e.preventDefault();
    const form = e.target;
    const sku = $('add-sku').value.trim(), cost = amount($('add-cost').value), price = amount($('add-price').value);
    if (!sku) { $('price-msg').textContent = 'Enter a SKU.'; return; }
    if (typeof cost !== 'number' || price === undefined) { $('price-msg').textContent = 'Enter prices as numbers, like 5.50.'; return; }
    if (prices.some(p => L.key(p.sku) === L.key(sku))) { $('price-search').value = sku; drawPrices(); $('price-msg').textContent = `${sku} is already on the sheet. Change its cost below.`; return; }
    if (!await savePrices({ op: 'price.add', item: { sku, name: $('add-name').value.trim(), cost, price } }, `Added ${sku}.`)) return;
    form.reset(); $('price-search').value = ''; drawPrices();
  };
  $('price-download').onclick = () => saveBlob(window.Sheets.write('Sheet1', [['Sku', 'Name', 'COST', 'SELLING PRICE'], ...prices.map(p => [p.sku, p.name, p.cost, p.price])], [22, 60, 10, 15]), 'ACC Price Sheet.xlsx');
  $('price-upload').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    notice('');
    try {
      let found = null;
      for (const s of await window.Sheets.read(f)) {
        const at = s.rows.findIndex(r => { const h = Array.from(r, L.key); return h.includes('SKU') && h.includes('COST'); });
        if (at >= 0) { found = { rows: s.rows, at }; break; }
      }
      if (!found) { notice('No "Sku" and "COST" columns were found. Upload a price sheet with those two headings.'); return; }
      const h = Array.from(found.rows[found.at], L.key), c = n => h.indexOf(n), seen = new Map();
      const val = v => typeof v === 'number' ? L.cents(v) : (amount(String(v === null || v === undefined ? '' : v)) ?? null);
      found.rows.slice(found.at + 1).forEach(r => {
        const sku = String(r[c('SKU')] === null || r[c('SKU')] === undefined ? '' : r[c('SKU')]).trim();
        if (sku) seen.set(L.key(sku), { sku, name: String(r[c('NAME')] || '').replace(/\s+/g, ' ').trim(), cost: val(r[c('COST')]), price: val(r[c('SELLING PRICE')]) });
      });
      if (!seen.size) { notice('The price sheet has headings but no items.'); return; }
      if (!confirm(`Replace the current price sheet with the ${plural(seen.size, 'item')} in ${f.name}, for everyone?`)) return;
      $('price-search').value = '';
      await savePrices({ op: 'price.replace', items: [...seen.values()] }, `Loaded ${plural(seen.size, 'item')}.`);
      drawPrices();
    } catch (err) { console.error(err); notice(explain(err, 'the price sheet')); }
  };
  $('price-reset').onclick = async () => {
    if (!confirm('Restore the original price sheet? Your cost changes and added items will be lost for everyone.')) return;
    $('price-search').value = '';
    await savePrices({ op: 'price.reset' }, 'Original price sheet restored.');
    drawPrices();
  };

  start().catch(e => {
    if (e.message === 'SIGN_IN') return;
    signedOut();
    $('login-msg').textContent = said(e);
  });
})();
