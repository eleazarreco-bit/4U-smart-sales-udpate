// Draws the shareable tables as pictures.
(function () {
  'use strict';
  const FONT = '"Source Sans 3", "Segoe UI", Arial, sans-serif', SCALE = 2;
  const INK = '#16233b', RED = '#c0271a', LINE = '#c5cedb';
  const STYLES = {
    row: { bg: '#ffffff', fg: INK, w: 400 },
    total: { bg: '#cfe6d4', fg: '#0f3d22', w: 700, h: 34 },
    grand: { bg: '#1f5c38', fg: '#ffffff', w: 700, h: 36 }
  };
  const font = (w, s) => `${w} ${s}px ${FONT}`;

  // columns: { head: 'Act Fee\nQty', align, strong, accent, min }   rows: { style, cells: [text], neg: [bool], hot: [bool] }
  function table({ title, subtitle, columns, rows, size = 16 }) {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    const pad = 11, rowH = 31, headH = 50, titleH = 56, m = 18;
    const w = columns.map((col, i) => {
      g.font = font(600, size - 1);
      let x = Math.max(...col.head.split('\n').map(t => g.measureText(t).width));
      rows.forEach(r => { g.font = font(r.style === 'row' && !col.strong ? 400 : 700, size); if (!(r.span && i <= 1)) x = Math.max(x, g.measureText(r.cells[i]).width); });
      return Math.ceil(Math.max(x + pad * 2, col.min || 0));
    });
    g.font = font(700, 23); const tw = g.measureText(title).width; g.font = font(400, 17);
    const need = tw + g.measureText(subtitle).width + 80, sum = w.reduce((a, b) => a + b, 0);
    if (sum < need) { const extra = Math.ceil((need - sum) / w.length); w.forEach((_, i) => { w[i] += extra; }); }
    const W = w.reduce((a, b) => a + b, 0);
    const H = titleH + headH + rows.reduce((s, r) => s + (STYLES[r.style].h || rowH), 0);
    c.width = (W + m * 2) * SCALE; c.height = (H + m * 2) * SCALE;
    g.scale(SCALE, SCALE);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W + m * 2, H + m * 2);
    g.translate(m, m);
    g.textBaseline = 'middle';

    g.fillStyle = '#1b3558'; g.fillRect(0, 0, W, titleH);
    g.fillStyle = '#ffffff'; g.font = font(700, 23); g.textAlign = 'left'; g.fillText(title, 16, titleH / 2 + 1);
    g.fillStyle = '#d5e2f2'; g.font = font(400, 17); g.textAlign = 'right'; g.fillText(subtitle, W - 16, titleH / 2 + 1);

    const text = (t, x, width, y, align) => {
      g.textAlign = align || 'center';
      g.fillText(t, align === 'left' ? x + pad : align === 'right' ? x + width - pad : x + width / 2, y);
    };
    let y = titleH, x = 0;
    columns.forEach((col, i) => {
      g.fillStyle = col.accent ? '#5b8a24' : '#d3e1f3'; g.fillRect(x, y, w[i], headH);
      g.fillStyle = col.accent ? '#ffffff' : INK; g.font = font(600, size - 1);
      const lines = col.head.split('\n');
      lines.forEach((t, k) => text(t, x, w[i], y + headH / 2 + 1 + (k - (lines.length - 1) / 2) * 18, col.align));
      x += w[i];
    });
    y += headH;
    const lines = [];
    let stripe = 0;
    rows.forEach(r => {
      const s = STYLES[r.style], h = s.h || rowH;
      stripe = r.style === 'row' ? stripe + 1 : 0;
      g.fillStyle = r.style === 'row' && stripe % 2 === 0 ? '#f3f6fa' : s.bg; g.fillRect(0, y, W, h);
      x = 0;
      columns.forEach((col, i) => {
        const hot = r.hot && r.hot[i];
        if (hot && r.style === 'row') { g.fillStyle = '#dcedc4'; g.fillRect(x, y, w[i], h); }
        g.fillStyle = r.neg && r.neg[i] && r.style !== 'grand' ? RED : s.fg;
        g.font = font(col.strong || hot ? 700 : s.w, size);
        if (r.span && i === 0) text(r.cells[0], 0, w[0] + w[1], y + h / 2 + 1, 'left');
        else if (!(r.span && i === 1)) text(r.cells[i], x, w[i], y + h / 2 + 1, col.align);
        x += w[i];
      });
      y += h; lines.push(y);
    });
    g.strokeStyle = LINE; g.lineWidth = 1; g.beginPath();
    lines.slice(0, -1).forEach(v => { g.moveTo(0, v - 0.5); g.lineTo(W, v - 0.5); });
    g.stroke();
    g.strokeStyle = '#1b3558'; g.strokeRect(0.5, 0.5, W - 1, H - 1);
    return c;
  }
  const ready = () => Promise.all([400, 600, 700].map(w => document.fonts.load(`${w} 16px "Source Sans 3"`))).catch(() => {});
  window.Picture = { table, ready };
})();
