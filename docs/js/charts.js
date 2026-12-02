// Biểu đồ SVG thuần, không thư viện. Nhãn người dùng chỉ đưa vào bằng textContent.
window.Charts = (function () {
  var NS = 'http://www.w3.org/2000/svg';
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
  var NOW = '#FF9900', BEFORE = '#3FA9BC';

  // Cột nhóm nằm ngang: dễ đọc trên màn 375px
  function grouped(rows, nowLabel, beforeLabel) {
    var wrap = document.createElement('div');
    var max = Math.max(1, ...rows.map(function (r) { return Math.max(Math.abs(r.current || 0), Math.abs(r.previous || 0)); }));
    var h = rows.length * 44;
    var svg = s('svg', { viewBox: '0 0 340 ' + h, class: 'chart', role: 'img' });
    rows.forEach(function (r, i) {
      var y = i * 44;
      svg.append(s('text', { x: 0, y: y + 11 }, r.label));
      [[r.previous, BEFORE, 16, beforeLabel], [r.current, NOW, 28, nowLabel]].forEach(function (b) {
        var w = Math.abs(b[0] || 0) / max * 270;
        var rect = s('rect', { x: 0, y: y + b[2], width: w, height: 10, rx: 3, fill: (b[0] || 0) < 0 ? '#FF8A80' : b[1] });
        rect.append(s('title', {}, b[3] + ': ' + window.Format.vnd(b[0])));
        svg.append(rect, s('text', { x: w + 5, y: y + b[2] + 9 }, b[0] === null ? '—' : window.Format.short(b[0])));
      });
    });
    wrap.append(svg, legend([{ color: BEFORE, label: beforeLabel }, { color: NOW, label: nowLabel }]));
    return wrap;
  }

  function pie(rows) {
    var colors = ['#FF9900', '#3FA9BC', '#6EE7B7', '#C4A7FF'];
    var total = rows.reduce(function (t, r) { return t + (r.current || 0); }, 0);
    var wrap = document.createElement('div');
    if (!total) {
      var p = document.createElement('p'); p.className = 'sub'; p.textContent = 'Tháng này chưa có khoản chi nào có số tiền.';
      wrap.append(p); return wrap;
    }
    var svg = s('svg', { viewBox: '0 0 200 200', class: 'chart', role: 'img', style: 'max-width:220px;margin:0 auto' });
    var angle = -Math.PI / 2, items = [];
    rows.forEach(function (r, i) {
      var share = (r.current || 0) / total;
      items.push({ color: colors[i], label: r.label + ' ' + (share * 100).toFixed(1).replace('.', ',') + '%' });
      if (!share) return;
      var end = angle + share * Math.PI * 2;
      var shape = share > 0.9999 ? s('circle', { cx: 100, cy: 100, r: 95, fill: colors[i] }) : s('path', {
        fill: colors[i], d: 'M100 100 L' + (100 + 95 * Math.cos(angle)) + ' ' + (100 + 95 * Math.sin(angle)) +
          ' A95 95 0 ' + (share > 0.5 ? 1 : 0) + ' 1 ' + (100 + 95 * Math.cos(end)) + ' ' + (100 + 95 * Math.sin(end)) + ' Z' });
      shape.append(s('title', {}, r.label + ': ' + window.Format.vnd(r.current)));
      svg.append(shape); angle = end;
    });
    wrap.append(svg, legend(items));
    return wrap;
  }
  return { grouped: grouped, pie: pie };
})();
