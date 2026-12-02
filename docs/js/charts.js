// Biểu đồ SVG thuần, không thư viện. Nhãn người dùng chỉ đưa vào bằng textContent.
window.Charts = (function () {
  var NS = 'http://www.w3.org/2000/svg';
  var COLORS = ['#FF9900', '#3FA9BC', '#6EE7B7', '#C4A7FF', '#FF8A80', '#FFE066', '#8FB8FF', '#F5A6D0'];
  function s(tag, attrs, text) {
    var n = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function legend(items) {
    var box = document.createElement('div');
    box.className = 'legend';
    items.forEach(function (it) {
      var span = document.createElement('span'), dot = document.createElement('i');
      dot.style.background = it.color;
      span.append(dot, document.createTextNode(it.label));
      box.append(span);
    });
    return box;
  }
  function empty(msg) {
    var p = document.createElement('p'); p.className = 'sub'; p.textContent = msg; return p;
  }

  // series: [{label, values}] ; labels: nhãn trục ngang ; kind: 'bar' | 'line'
  function series(labels, list, kind) {
    var max = Math.max(0, ...list.map(function (x) { return Math.max(0, ...x.values); }));
    if (!max) return empty('Chưa có số liệu trong khoảng thời gian này.');
    var W = 340, left = 40, top = 12, h = 160, slot = (W - left) / labels.length;
    var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + (top + h + 22), class: 'chart', role: 'img' });
    function y(v) { return top + h - v / max * h; }
    [0, 0.5, 1].forEach(function (f) {
      svg.append(s('line', { x1: left, x2: W, y1: y(max * f), y2: y(max * f), stroke: 'rgba(255,255,255,.18)' }),
        s('text', { x: 0, y: y(max * f) + 4 }, window.Format.short(max * f)));
    });
    labels.forEach(function (l, i) { svg.append(s('text', { x: left + slot * (i + 0.5), y: top + h + 16, 'text-anchor': 'middle' }, l)); });
    list.forEach(function (x, n) {
      var color = COLORS[n % COLORS.length], bw = Math.min(28, slot * 0.8 / list.length);
      function tip(node, i) { node.append(s('title', {}, x.label + ' ' + labels[i] + ': ' + window.Format.vnd(x.values[i]))); return node; }
      if (kind === 'line' && labels.length > 1) {
        svg.append(s('polyline', { fill: 'none', stroke: color, 'stroke-width': 2.5,
          points: x.values.map(function (v, i) { return (left + slot * (i + 0.5)) + ',' + y(v); }).join(' ') }));
      }
      x.values.forEach(function (v, i) {
        if (kind === 'line') svg.append(tip(s('circle', { cx: left + slot * (i + 0.5), cy: y(v), r: 4, fill: color }), i));
        else svg.append(tip(s('rect', { x: left + slot * (i + 0.5) - bw * list.length / 2 + bw * n, y: y(v), width: Math.max(1, bw - 1), height: top + h - y(v), rx: 2, fill: color }), i));
      });
    });
    var wrap = document.createElement('div');
    wrap.append(svg, legend(list.map(function (x, n) { return { color: COLORS[n % COLORS.length], label: x.label }; })));
    return wrap;
  }

  function pie(rows) {
    var total = rows.reduce(function (t, r) { return t + (r.current || 0); }, 0);
    if (!total) return empty('Tháng này chưa có khoản chi nào có số tiền.');
    var wrap = document.createElement('div');
    var svg = s('svg', { viewBox: '0 0 200 200', class: 'chart', role: 'img', style: 'max-width:200px;margin:0 auto' });
    var angle = -Math.PI / 2, items = [];
    rows.forEach(function (r, i) {
      var share = (r.current || 0) / total;
      if (!share) return;
      items.push({ color: COLORS[i], label: r.label + ' ' + (share * 100).toFixed(1).replace('.', ',') + '%' });
      var end = angle + share * Math.PI * 2;
      var shape = share > 0.9999 ? s('circle', { cx: 100, cy: 100, r: 95, fill: COLORS[i] }) : s('path', {
        fill: COLORS[i], d: 'M100 100 L' + (100 + 95 * Math.cos(angle)) + ' ' + (100 + 95 * Math.sin(angle)) +
          ' A95 95 0 ' + (share > 0.5 ? 1 : 0) + ' 1 ' + (100 + 95 * Math.cos(end)) + ' ' + (100 + 95 * Math.sin(end)) + ' Z' });
      shape.append(s('title', {}, r.label + ': ' + window.Format.vnd(r.current)));
      svg.append(shape); angle = end;
    });
    wrap.append(svg, legend(items));
    return wrap;
  }
  return { series: series, pie: pie };
})();
