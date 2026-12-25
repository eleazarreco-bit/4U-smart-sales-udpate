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

  /* ---------- saved on this browser ---------- */
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    drop(k) { try { localStorage.removeItem(k); } catch (e) { /* storage is blocked */ } }
  };
  const original = () => window.DEFAULT_PRICES.map(p => ({ ...p }));
  const savedPrices = store.get('s4u.prices'), savedInhouse = store.get('s4u.inhouse');
  let prices = Array.isArray(savedPrices) ? savedPrices : original();
  let inhouse = Array.isArray(savedInhouse) ? savedInhouse : [];
  let pdr = null, pics = {}, run = 0;

  function savePrices(msg) {
    $('price-msg').textContent = store.set('s4u.prices', prices) ? msg : 'Changed for now, but this browser is blocking saved data. Download the Excel file to keep it.';
    render();
  }

  /* ---------- tabs ---------- */
  const tabs = ['update', 'prices'];
  function show(name) {
    tabs.forEach(t => {
      const on = t === name;
      $('tab-' + t).setAttribute('aria-selected', on); $('tab-' + t).tabIndex = on ? 0 : -1; $('view-' + t).hidden = !on;
    });
    notice('');
  }
  tabs.forEach((t, i) => {
    $('tab-' + t).onclick = () => show(t);
    $('tab-' + t).onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const o = tabs[1 - i]; show(o); $('tab-' + o).focus(); } };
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
      pdr = next;
      render();
    } catch (e) { console.error(e); notice(explain(e, 'the PDR')); }
  }
  $('pdr').onchange = async e => { const f = e.target.files[0]; await loadPdr(f); e.target.value = ''; };
  const drop = $('drop');
  ['dragover', 'drop'].forEach(t => window.addEventListener(t, e => e.preventDefault()));
  drop.addEventListener('dragover', () => drop.classList.add('over'));
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { drop.classList.remove('over'); loadPdr(e.dataTransfer.files[0]); });

  /* ---------- sales update ---------- */
  const day = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const period = () => !pdr.from ? '' : +pdr.from === +pdr.to ? day(pdr.to) : `${day(pdr.from)} to ${day(pdr.to)}`;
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
      if (i.cost === null) {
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
  async function render() {
    drawInhouse();
    if (!pdr) return;
    const id = ++run;
    const skip = new Set(inhouse.map(L.receiptKey));
    const rows = pdr.rows.filter(r => !skip.has(r.rkey));
    const u = L.salesUpdate(rows), ppp = L.pppCheck(rows, prices), winners = ppp.filter(p => p.status === 'winner'), missing = ppp.filter(p => p.status === 'missing');

    drop.classList.add('done');
    $('upload-title').textContent = pdr.file;
    $('upload-detail').textContent = `${stamp()}. ${plural(new Set(rows.map(r => r.rkey)).size, 'receipt')} counted.`;
    $('upload-label').textContent = 'Upload another PDR';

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
    $('results').hidden = false;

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
    $('inhouse-list').replaceChildren(...inhouse.map(n => {
      const hit = byKey.get(L.receiptKey(n));
      const b = el('button', { className: 'link remove', type: 'button', textContent: 'Remove', 'aria-label': 'Remove receipt ' + n });
      b.onclick = () => { inhouse = inhouse.filter(x => x !== n); saveInhouse(`Removed ${n}.`); };
      return el('li', { className: hit ? 'on' : '' }, el('span', { textContent: n }), el('span', { textContent: !pdr ? '' : hit ? `Ignored, ${L.storeName(hit.store, hit.location)}` : 'Not in this PDR' }), b);
    }));
    $('inhouse-clear').hidden = inhouse.length < 2;
  }
  function saveInhouse(msg) {
    $('inhouse-msg').textContent = store.set('s4u.inhouse', inhouse) ? msg : msg + ' This browser is blocking saved data, so the list will clear when you close the page.';
    render();
  }
  $('inhouse-form').onsubmit = e => {
    e.preventDefault();
    const words = $('inhouse-input').value.split(/[\s,;]+/).filter(Boolean), have = new Set(inhouse.map(L.receiptKey)), bad = [];
    let added = 0;
    words.forEach(w => {
      const k = L.receiptKey(w);
      if (!/\d{6,}/.test(k)) bad.push(w);
      else if (!have.has(k)) { have.add(k); inhouse.push(/^\d/.test(w) ? 'R' + w : w.toUpperCase()); added++; }
    });
    $('inhouse-input').value = bad.join(' ');
    saveInhouse(!words.length ? 'Enter at least one receipt #.' : bad.length ? `Not a receipt #: ${bad.join(', ')}` : added ? `${plural(added, 'receipt')} added.` : 'Already on the list.');
  };
  $('inhouse-input').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('inhouse-form').requestSubmit(); } };
  $('inhouse-clear').onclick = () => { if (confirm('Remove all in-house receipts from the list?')) { inhouse = []; saveInhouse('List cleared.'); } };

  /* ---------- price sheet ---------- */
  function amount(text) { // null when empty, undefined when not a price
    const s = text.replace(/[$,\s]/g, '');
    if (!s) return null;
    return /^(\d+\.?\d*|\.\d+)$/.test(s) ? L.cents(parseFloat(s)) : undefined;
  }
  const shown = v => typeof v === 'number' ? v.toFixed(2) : '';
  function drawPrices() {
    const q = L.key($('price-search').value), first = new Map(window.DEFAULT_PRICES.map(p => [L.key(p.sku), p]));
    const list = prices.filter(p => !q || L.key(p.sku + ' ' + p.name).includes(q));
    $('price-rows').replaceChildren(...list.map(p => {
      const was = first.get(L.key(p.sku));
      const field = (k, label) => {
        const i = el('input', { value: shown(p[k]), inputMode: 'decimal', autocomplete: 'off', 'aria-label': `${label} for ${p.sku}` });
        const note = el('span', { className: 'was' });
        const mark = () => { note.textContent = k === 'cost' && was && was.cost !== p.cost ? `was ${was.cost === null ? 'empty' : money(was.cost)}` : ''; note.hidden = !note.textContent; };
        mark();
        i.onchange = () => {
          const v = amount(i.value);
          i.setAttribute('aria-invalid', v === undefined);
          if (v === undefined) { $('price-msg').textContent = `Enter ${p.sku} as a number, like 5.50.`; return; }
          p[k] = v; i.value = shown(v); mark();
          savePrices(`Saved ${label.toLowerCase()} for ${p.sku}.`);
        };
        i.onkeydown = e => { if (e.key === 'Enter') i.blur(); };
        return el('td', { className: 'n' }, i, note);
      };
      const b = el('button', { className: 'link remove', type: 'button', textContent: 'Remove', 'aria-label': 'Remove ' + p.sku });
      b.onclick = () => { if (confirm(`Remove ${p.sku} from the price sheet?`)) { prices = prices.filter(x => x !== p); drawPrices(); savePrices(`Removed ${p.sku}.`); } };
      return el('tr', null, el('td', { textContent: p.sku }), el('td', { className: 'name', textContent: p.name }), field('cost', 'Cost'), field('price', 'Selling price'), el('td', null, b));
    }));
    if (!list.length) $('price-rows').append(el('tr', null, el('td', { colSpan: 5, textContent: 'No items match. Clear the search, or add the item above.' })));
  }
  $('price-search').oninput = drawPrices;
  $('price-add').onsubmit = e => {
    e.preventDefault();
    const sku = $('add-sku').value.trim(), cost = amount($('add-cost').value), price = amount($('add-price').value);
    if (!sku) { $('price-msg').textContent = 'Enter a SKU.'; return; }
    if (typeof cost !== 'number' || price === undefined) { $('price-msg').textContent = 'Enter prices as numbers, like 5.50.'; return; }
    if (prices.some(p => L.key(p.sku) === L.key(sku))) { $('price-search').value = sku; drawPrices(); $('price-msg').textContent = `${sku} is already on the sheet. Change its cost below.`; return; }
    prices.unshift({ sku, name: $('add-name').value.trim(), cost, price });
    e.target.reset(); $('price-search').value = ''; drawPrices(); savePrices(`Added ${sku}.`);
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
      if (!confirm(`Replace the current price sheet with the ${plural(seen.size, 'item')} in ${f.name}?`)) return;
      prices = [...seen.values()]; $('price-search').value = ''; drawPrices(); savePrices(`Loaded ${plural(prices.length, 'item')}.`);
    } catch (err) { console.error(err); notice(explain(err, 'the price sheet')); }
  };
  $('price-reset').onclick = () => {
    if (!confirm('Restore the original price sheet? Your cost changes and added items will be lost.')) return;
    prices = original(); store.drop('s4u.prices'); $('price-search').value = ''; drawPrices(); $('price-msg').textContent = 'Original price sheet restored.'; render();
  };

  drawPrices(); drawInhouse();
})();
