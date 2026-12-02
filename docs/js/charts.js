// Biểu đồ SVG/HTML thuần, không thư viện. Nhãn người dùng chỉ đưa vào bằng textContent.
window.Charts = (function () {
  var NS = 'http://www.w3.org/2000/svg';
  // Bảng màu phân loại cho nền tối, thứ tự cố định (an toàn cho người mù màu)
  var COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
  var OTHER = '#8a94a3';
  function color(i) { return i < COLORS.length ? COLORS[i] : OTHER; }
  function s(tag, attrs, text) {
    var n = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function dot(c) { var i = h('i'); i.style.background = c; return i; }
  function pct(v, total) { return total ? (v / total * 100).toFixed(1).replace('.', ',') + '%' : '0%'; }

  // items: [{label, value, color}] — vòng tròn tỉ trọng kèm chú giải
  function donut(items, caption) {
    var shown = items.filter(function (i) { return i.value > 0; });
    var total = shown.reduce(function (t, i) { return t + i.value; }, 0);
    var wrap = h('div', 'donut-wrap');
    var svg = s('svg', { viewBox: '0 0 160 160', class: 'chart', role: 'img', 'aria-label': caption });
    var R = 62, C = 2 * Math.PI * R, offset = 0;
    shown.forEach(function (i) {
      var len = i.value / total * C;
      var ring = s('circle', { cx: 80, cy: 80, r: R, fill: 'none', stroke: i.color, 'stroke-width': 26,
        'stroke-dasharray': Math.max(0, len - (shown.length > 1 ? 2 : 0)) + ' ' + C, 'stroke-dashoffset': -offset, transform: 'rotate(-90 80 80)' });
      ring.append(s('title', {}, i.label + ': ' + window.Format.vnd(i.value) + ' (' + pct(i.value, total) + ')'));
      svg.append(ring); offset += len;
    });
    svg.append(s('text', { x: 80, y: 82, 'text-anchor': 'middle', class: 'center-big' }, window.Format.short(total)),
      s('text', { x: 80, y: 98, 'text-anchor': 'middle' }, caption));
    var keys = h('div', 'keys');
    shown.forEach(function (i) {
      var line = h('div');
      line.append(dot(i.color), h('span', '', i.label), h('b', '', pct(i.value, total)));
      keys.append(line);
    });
    wrap.append(svg, keys);
    return wrap;
  }

  // Thanh ngang xếp hạng; % tính trên total
  function bars(items, total) {
    var wrap = h('div');
    var max = Math.max(1, ...items.map(function (i) { return i.value; }));
    items.forEach(function (i) {
      var line = h('div', 'bar-row'), top = h('div', 'bar-top'), track = h('div', 'track'), fill = h('i');
      top.append(h('span', '', i.label), h('em', '', window.Format.vnd(i.value)), h('b', '', pct(i.value, total)));
      fill.style.width = (i.value / max * 100) + '%'; fill.style.background = i.color;
      track.append(fill); line.append(top, track); wrap.append(line);
    });
    return wrap;
  }

  // Cột chồng theo tháng. series: [{label, color, values}]
  function stacked(labels, series, wide) {
    var totals = labels.map(function (_, i) { return series.reduce(function (t, x) { return t + x.values[i]; }, 0); });
    var max = Math.max(1, ...totals);
    // Khung rộng trên máy tính để chữ không bị phóng to
    var W = wide && window.innerWidth >= 760 ? 960 : 340, left = 38, right = 12, top = 18, H = 150, slot = (W - left - right) / labels.length, bw = Math.min(34, slot * 0.64);
    var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + (top + H + 22), class: 'chart', role: 'img' });
    [0, 0.5, 1].forEach(function (f) {
      var y = top + H - f * H;
      svg.append(s('line', { x1: left, x2: W, y1: y, y2: y, stroke: 'rgba(255,255,255,.12)' }), s('text', { x: 0, y: y + 4 }, window.Format.short(max * f)));
    });
    labels.forEach(function (l, i) {
      var x = left + slot * (i + 0.5) - bw / 2, y = top + H;
      series.forEach(function (se) {
        var v = se.values[i];
        if (!v) return;
        var hh = v / max * H; y -= hh;
        var r = s('rect', { x: x, y: y, width: bw, height: Math.max(1, hh - 2), rx: 2, fill: se.color });
        r.append(s('title', {}, se.label + ' ' + l + ': ' + window.Format.vnd(v)));
        svg.append(r);
      });
      // Quá nhiều cột thì chỉ ghi tổng ở cột cao nhất và cột cuối
      if (totals[i] && (labels.length <= 6 || totals[i] === max || i === labels.length - 1)) {
        svg.append(s('text', { x: x + bw / 2, y: y - 5, 'text-anchor': 'middle' }, window.Format.short(totals[i])));
      }
      svg.append(s('text', { x: x + bw / 2, y: top + H + 16, 'text-anchor': 'middle' }, labels.length > 6 ? l.slice(0, 2) : l));
    });
    var wrap = h('div'), keys = h('div', 'legend');
    series.forEach(function (se) { var k = h('span'); k.append(dot(se.color), document.createTextNode(se.label)); keys.append(k); });
    wrap.append(svg, keys);
    return wrap;
  }
  return { color: color, OTHER: OTHER, pct: pct, donut: donut, bars: bars, stacked: stacked };
})();
