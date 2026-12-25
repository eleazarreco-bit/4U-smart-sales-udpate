// Small reader and writer for .xlsx, .xlsm and .csv files. Everything runs in the browser.
(function () {
  'use strict';
  const dec = new TextDecoder('utf-8');

  function unescapeXml(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
    });
  }
  const attr = (tag, name) => {
    const m = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(tag);
    return m ? unescapeXml(m[1] !== undefined ? m[1] : m[2]) : null;
  };
  function joinText(xml) {
    let out = '';
    xml = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
    const re = /<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g;
    let m;
    while ((m = re.exec(xml))) out += unescapeXml(m[1]);
    return out;
  }

  async function unzip(buffer) {
    const v = new DataView(buffer), n = buffer.byteLength;
    let end = -1;
    for (let i = n - 22; i >= Math.max(0, n - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error('NOT_XLSX');
    const files = new Map();
    let p = v.getUint32(end + 16, true);
    for (let i = v.getUint16(end + 10, true); i > 0; i--) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
      const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
      files.set(dec.decode(new Uint8Array(buffer, p + 46, nl)), { method, size, at: v.getUint32(p + 42, true) });
      p += 46 + nl + xl + cl;
    }
    return async name => {
      const f = files.get(name);
      if (!f) return null;
      const start = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
      const raw = new Uint8Array(buffer, start, f.size);
      if (f.method === 0) return dec.decode(raw);
      if (typeof DecompressionStream === 'undefined') throw new Error('OLD_BROWSER');
      return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
  }

  function colIndex(ref) {
    let c = 0;
    for (let i = 0; i < ref.length; i++) {
      const k = ref.charCodeAt(i) & 0xdf;
      if (k < 65 || k > 90) break;
      c = c * 26 + k - 64;
    }
    return c - 1;
  }

  function parseSheet(xml, shared) {
    const rows = [];
    const rowRe = /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
    let r;
    while ((r = rowRe.exec(xml))) {
      const row = [];
      const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
      let c;
      while (r[2] && (c = cellRe.exec(r[2]))) {
        const ref = attr(c[1], 'r'), type = attr(c[1], 't'), at = ref ? colIndex(ref) : row.length;
        if (!c[2]) continue;
        let val = null;
        if (type === 'inlineStr') val = joinText(c[2]);
        else {
          const m = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(c[2]);
          if (m) {
            if (type === 's') val = shared[+m[1]];
            else if (type === 'str' || type === 'e') val = unescapeXml(m[1]);
            else val = m[1] === '' ? null : Number(m[1]);
          }
        }
        row[at] = val;
      }
      rows.push(row);
    }
    return rows;
  }

  function parseCsv(text) {
    const rows = [[]];
    let cell = '', quoted = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
        else cell += ch;
      } else if (ch === '"' && cell === '') quoted = true;
      else if (ch === ',' || ch === '\n') {
        rows[rows.length - 1].push(cell.replace(/\r$/, '')); cell = '';
        if (ch === '\n') rows.push([]);
      } else cell += ch;
    }
    rows[rows.length - 1].push(cell.replace(/\r$/, ''));
    return rows;
  }

  // Returns [{ name, rows }] where each row is an array of cell values.
  async function read(file) {
    const buffer = await file.arrayBuffer();
    const head = new Uint8Array(buffer.slice(0, 4));
    if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error('OLD_XLS');
    if (!(head[0] === 0x50 && head[1] === 0x4b)) {
      if (/\.csv$/i.test(file.name)) return [{ name: file.name, rows: parseCsv(dec.decode(buffer)) }];
      throw new Error('NOT_XLSX');
    }
    const get = await unzip(buffer);
    const book = await get('xl/workbook.xml'), rels = await get('xl/_rels/workbook.xml.rels');
    if (!book || !rels) throw new Error('NOT_XLSX');
    const target = {};
    (rels.match(/<(?:\w+:)?Relationship\b[^>]*>/g) || []).forEach(t => { target[attr(t, 'Id')] = attr(t, 'Target'); });
    const shared = [], ss = await get('xl/sharedStrings.xml');
    if (ss) {
      const re = /<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g;
      let m;
      while ((m = re.exec(ss))) shared.push(joinText(m[1] || ''));
    }
    const out = [];
    for (const t of book.match(/<(?:\w+:)?sheet\s[^>]*>/g) || []) {
      const path = target[attr(t, '\\w+:id')];
      if (!path) continue;
      const xml = await get(path[0] === '/' ? path.slice(1) : 'xl/' + path);
      if (xml) out.push({ name: attr(t, 'name'), rows: parseSheet(xml, shared) });
    }
    return out;
  }

  /* ---------- writer ---------- */
  function crc32(b) {
    let c = ~0;
    for (let i = 0; i < b.length; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    return ~c >>> 0;
  }
  function zip(entries) {
    const enc = new TextEncoder(), parts = [], central = [];
    let at = 0;
    for (const [name, text] of entries) {
      const nb = enc.encode(name), body = enc.encode(text), crc = crc32(body);
      const fields = () => { // shared by the local and the central header
        const h = new DataView(new ArrayBuffer(26));
        [[0, 20], [2, 0x0800], [4, 0], [6, 0], [8, 0x21]].forEach(([o, x]) => h.setUint16(o, x, true));
        h.setUint32(10, crc, true); h.setUint32(14, body.length, true); h.setUint32(18, body.length, true);
        h.setUint16(22, nb.length, true);
        return new Uint8Array(h.buffer);
      };
      const local = [new Uint8Array([0x50, 0x4b, 3, 4]), fields(), nb, body];
      const tail = new DataView(new ArrayBuffer(14));
      tail.setUint32(10, at, true);
      central.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), fields(), new Uint8Array(tail.buffer), nb);
      local.forEach(x => { parts.push(x); at += x.length; });
    }
    const size = central.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true);
    e.setUint32(12, size, true); e.setUint32(16, at, true);
    return new Blob([...parts, ...central, e.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function write(sheetName, rows, widths) {
    const x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', ns = 'http://schemas.openxmlformats.org/';
    const body = rows.map((r, i) => `<row r="${i + 1}">` + r.map((v, j) => {
      const ref = String.fromCharCode(65 + j) + (i + 1);
      if (v === null || v === undefined || v === '') return '';
      return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    }).join('') + '</row>').join('');
    return zip([
      ['[Content_Types].xml', `${x}<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`],
      ['_rels/.rels', `${x}<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${ns}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `${x}<workbook xmlns="${ns}spreadsheetml/2006/main" xmlns:r="${ns}officeDocument/2006/relationships"><sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `${x}<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${ns}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
      ['xl/worksheets/sheet1.xml', `${x}<worksheet xmlns="${ns}spreadsheetml/2006/main"><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData></worksheet>`]
    ]);
  }

  window.Sheets = { read, write };
})();
