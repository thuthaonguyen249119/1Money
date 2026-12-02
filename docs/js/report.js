// Báo cáo Summary: Chi tiêu và Đầu tư, tính trên dữ liệu server trả về
window.Report = (function () {
  var F = window.Format, C = window.Charts;
  var RANGES = [[1, '1 tháng'], [3, '3 tháng'], [6, '6 tháng'], [12, '1 năm']];
  // Màu gắn cố định với loại, bật/tắt bộ lọc không đổi màu
  var TYPES = [['fixed', 'Cố định', C.color(0)], ['adhoc', 'Phát sinh', C.color(1)], ['variable', 'Không cố định', C.color(2)], ['card', 'Thẻ tín dụng', C.color(3)]];
  var state = { range: 1, section: 'spend', types: { fixed: true, adhoc: true, variable: true, card: true }, invMode: 'period' };

  function h(tag, cls) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    [].slice.call(arguments, 2).flat(Infinity).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.append(c); });
    return n;
  }
  function panel(title, span) { return h('section', 'report' + (span ? ' span' : ''), h('h2', '', title), [].slice.call(arguments, 2)); }
  function tile(label, value, sub, subCls) { return h('div', 'tile', h('span', '', label), h('b', '', value), sub ? h('small', subCls || '', sub) : null); }
  function chips(options, isOn, onPick, cls) {
    return h('div', 'chips ' + (cls || ''), options.map(function (o) {
      var b = h('button', isOn(o[0]) ? 'on' : '', o[2] ? dot(o[2]) : null, o[1]);
      b.type = 'button'; b.setAttribute('aria-pressed', isOn(o[0]));
      b.onclick = function () { onPick(o[0]); };
      return b;
    }));
  }
  function dot(c) { var i = h('i'); i.style.background = c; return i; }
  function sum(rows) { return rows.reduce(function (t, r) { return t + r.amount; }, 0); }
  function shift(id, back) {
    var n = +id.slice(0, 4) * 12 + (+id.slice(5) - 1) - back;
    return Math.floor(n / 12) + '-' + ('0' + (n % 12 + 1)).slice(-2);
  }
  function period(end, length) {
    var ids = [];
    for (var i = length - 1; i >= 0; i--) ids.push(shift(end, i));
    return ids;
  }
  function inIds(ids) { return function (r) { return ids.indexOf(r.month) !== -1; }; }
  function group(rows, keyOf) {
    var map = new Map();
    rows.forEach(function (r) { var k = keyOf(r); map.set(k, (map.get(k) || []).concat([r])); });
    return Array.from(map.values());
  }
  function monthLabel(id) { return id.slice(5) + '/' + id.slice(2, 4); }

  function spendReport(data, ids, redraw) {
    var picked = function (r) { return state.types[r.type]; };
    var rows = data.summary.spend.filter(picked).filter(inIds(ids));
    var before = data.summary.spend.filter(picked).filter(inIds(period(shift(ids[0], 1), ids.length)));
    var total = sum(rows), prev = sum(before);
    var filter = h('div', 'span', chips(TYPES, function (k) { return state.types[k]; }, function (k) { state.types[k] = !state.types[k]; redraw(); }, 'filter'));
    if (!total) return [filter, panel('Chi tiêu', true, h('p', 'sub', 'Không có khoản chi nào trong kỳ và bộ lọc đang chọn.'))];

    var types = TYPES.filter(function (t) { return state.types[t[0]]; }).map(function (t) {
      return { key: t[0], label: t[1], color: t[2], value: sum(rows.filter(function (r) { return r.type === t[0]; })) };
    });
    var topType = types.slice().sort(function (a, b) { return b.value - a.value; })[0];
    var names = group(rows, function (r) { return r.type + '|' + r.name; }).map(function (g) {
      var t = TYPES.filter(function (x) { return x[0] === g[0].type; })[0];
      return { label: g[0].name + ' · ' + t[1], value: sum(g), color: t[2] };
    }).sort(function (a, b) { return b.value - a.value; });
    var top = names.slice(0, 8);
    if (names.length > 8) top.push({ label: 'Khác (' + (names.length - 8) + ' khoản)', value: names.slice(8).reduce(function (t, x) { return t + x.value; }, 0), color: C.OTHER });
    var created = data.months.filter(function (m) { return ids.indexOf(m.id) !== -1; }).length || 1;
    var change = prev ? (total - prev) / prev : null;

    return [filter,
      h('div', 'tiles span',
        tile('Tổng chi tiêu', F.vnd(total), change === null ? 'Kỳ trước không có số liệu' : F.pct(change) + ' so với kỳ trước', change > 0 ? 'bad' : change < 0 ? 'good' : ''),
        tile('Trung bình mỗi tháng', F.vnd(Math.round(total / created)), 'Trên ' + created + ' tháng có dữ liệu'),
        tile('Loại cao nhất', topType.label, C.pct(topType.value, total) + ' · ' + F.vnd(topType.value)),
        tile('Khoản cao nhất', names[0].label.split(' · ')[0], C.pct(names[0].value, total) + ' · ' + F.vnd(names[0].value))),
      panel('Tỉ trọng theo loại', false, h('p', 'headline', topType.label + ' chiếm tỉ trọng cao nhất: ' + C.pct(topType.value, total) + ' tổng chi.'), C.donut(types, 'Tổng chi')),
      panel('Khoản chi chiếm nhiều nhất', false, C.bars(top, total)),
      ids.length > 1 ? panel('Xu hướng theo tháng', true, C.stacked(ids.map(monthLabel), types.map(function (t) {
        return { label: t.label, color: t.color, values: ids.map(function (id) { return sum(rows.filter(function (r) { return r.month === id && r.type === t.key; })); }) };
      }), true)) : null,
      h('p', 'sub span', 'Gồm khoản đã trả và chưa trả đã có số tiền. Không gồm đầu tư và tiết kiệm.')];
  }

  function investReport(data, ids, redraw) {
    var end = ids[ids.length - 1], inPeriod = state.invMode === 'period';
    var cats = data.investment.categories;
    var deps = data.investment.deposits.map(function (d) { return { month: d.date.slice(0, 7), item_id: d.item_id, amount: d.amount }; })
      .filter(inPeriod ? inIds(ids) : function (d) { return d.month <= end; });
    var total = sum(deps);
    var mode = h('div', 'span', chips([['period', 'Nạp trong kỳ'], ['all', 'Lũy kế đến ' + F.month(end)]],
      function (k) { return state.invMode === k; }, function (k) { state.invMode = k; redraw(); }, 'filter'));
    if (!total) return [mode, panel('Đầu tư', true, h('p', 'sub', inPeriod ? 'Không có lần nạp nào trong kỳ. Chọn kỳ dài hơn hoặc xem Lũy kế.' : 'Chưa có tiền đầu tư.'))];

    var list = cats.map(function (c, n) {
      var items = c.items.map(function (i) { return { label: i.name, value: sum(deps.filter(function (d) { return d.item_id === i.id; })), color: C.color(n) }; })
        .filter(function (i) { return i.value > 0; }).sort(function (a, b) { return b.value - a.value; });
      return { label: c.name, color: C.color(n), items: items, ids: c.items.map(function (i) { return i.id; }), value: items.reduce(function (t, i) { return t + i.value; }, 0) };
    }).filter(function (c) { return c.value > 0; });
    var ranked = list.slice().sort(function (a, b) { return b.value - a.value; });
    var topItem = list.reduce(function (all, c) { return all.concat(c.items); }, []).sort(function (a, b) { return b.value - a.value; })[0];

    return [mode,
      h('div', 'tiles span',
        tile(inPeriod ? 'Nạp trong kỳ' : 'Tổng lũy kế', F.vnd(total), deps.length + ' lần nạp'),
        tile('Số danh mục', String(list.length), 'có tiền trong phạm vi xem'),
        tile('Danh mục cao nhất', ranked[0].label, C.pct(ranked[0].value, total) + ' · ' + F.vnd(ranked[0].value)),
        tile('Tên con cao nhất', topItem.label, C.pct(topItem.value, total) + ' tổng đầu tư')),
      panel('Tỉ trọng theo danh mục', false, h('p', 'headline', ranked[0].label + ' chiếm tỉ trọng cao nhất: ' + C.pct(ranked[0].value, total) + '.'), C.donut(ranked, 'Đầu tư')),
      ids.length > 1 ? panel('Tiền nạp theo tháng', false, C.stacked(ids.map(monthLabel), list.map(function (c) {
        return { label: c.label, color: c.color, values: ids.map(function (id) {
          return sum(data.investment.deposits.filter(function (d) { return d.date.slice(0, 7) === id && c.ids.indexOf(d.item_id) !== -1; }));
        }) };
      }))) : null,
      ranked.map(function (c) {
        return panel(c.label + ' · ' + C.pct(c.value, total) + ' tổng', false,
          h('p', 'sub', F.vnd(c.value) + '. Phần trăm dưới đây tính trong danh mục này.'), C.bars(c.items, c.value));
      })];
  }

  function render(data, redraw) {
    var ids = period(data.summary.month, state.range);
    var range = ids.length > 1 ? F.month(ids[0]) + ' – ' + F.month(ids[ids.length - 1]) : 'Tháng ' + F.month(ids[0]);
    return h('div', 'dash',
      h('div', 'span', chips(RANGES, function (k) { return state.range === k; }, function (k) { state.range = k; redraw(); }),
        h('p', 'sub', 'Kỳ báo cáo: ' + range)),
      h('div', 'span seg', [['spend', 'Báo cáo Chi tiêu'], ['invest', 'Báo cáo Đầu tư']].map(function (o) {
        var b = h('button', state.section === o[0] ? 'on' : '', o[1]);
        b.type = 'button'; b.onclick = function () { state.section = o[0]; redraw(); };
        return b;
      })),
      (state.section === 'spend' ? spendReport : investReport)(data, ids, redraw));
  }
  return { render: render };
})();
