// Toàn bộ công thức nghiệp vụ. Hàm thuần: luôn tính lại từ dữ liệu gốc, không cộng dồn.
function sum_(rows, key) {
  return rows.reduce(function (t, r) { return t + (r[key || 'amount'] || 0); }, 0);
}
function inMonth_(rows, monthId) { return rows.filter(function (r) { return r.date.slice(0, 7) === monthId; }); }
function prevMonthId_(id) {
  var y = +id.slice(0, 4), m = +id.slice(5) - 1;
  if (m === 0) { m = 12; y -= 1; }
  return y + '-' + ('0' + m).slice(-2);
}
function cardTotal_(db, monthId, cardId) {
  return sum_(inMonth_(db.card_tx, monthId).filter(function (t) { return t.card_id === cardId; }));
}
function itemTotal_(db, monthId, itemId) {
  return sum_(inMonth_(db.inv_dep, monthId).filter(function (d) { return d.item_id === itemId; }));
}
function linkOf_(db, monthId, refId) {
  return db.links.filter(function (l) { return l.month === monthId && l.ref_id === refId; })[0];
}
// Mặc định: thẻ chưa trả; tiền nạp đầu tư coi như đã dùng từ nguồn tiền
function linkedRow_(db, monthId, refId, name, meta, type, amount) {
  var link = linkOf_(db, monthId, refId);
  return { id: refId, name: name, meta: meta, type: type, amount: amount, linked: true,
    is_paid: link ? link.is_paid : type === 'invest', version: link ? link.version : 0 };
}

function monthExpenses_(db, month) {
  var rows = db.expenses.filter(function (e) { return e.month === month.id; })
    .sort(function (a, b) { return a.sort_order - b.sort_order; })
    .map(function (e) {
      return { id: e.id, name: e.name, type: e.type, amount: e.amount, is_paid: e.is_paid, version: e.version, linked: false };
    });
  db.cards.forEach(function (c) {
    var total = cardTotal_(db, month.id, c.id);
    if (total > 0) rows.push(linkedRow_(db, month.id, 'card:' + c.id, c.name, 'Thẻ tín dụng', 'card', total));
  });
  db.inv_items.forEach(function (i) {
    var total = itemTotal_(db, month.id, i.id);
    var cat = db.inv_cats.filter(function (c) { return c.id === i.cat_id; })[0];
    if (total > 0) rows.push(linkedRow_(db, month.id, 'inv:' + i.id, i.name, 'Đầu tư · ' + (cat ? cat.name : ''), 'invest', total));
  });
  return rows;
}

// Tính tuần tự mọi tháng để chuyển số dư: Dư tháng trước = Tổng nguồn(t-1) - Đã trả(t-1)
function computeMonths_(db) {
  var carry = 0;
  return db.months.slice().sort(function (a, b) { return a.id < b.id ? -1 : 1; }).map(function (m) {
    var items = monthExpenses_(db, m);
    var paid = sum_(items.filter(function (i) { return i.is_paid; }));
    var unpaid = sum_(items.filter(function (i) { return !i.is_paid; }));
    var total = carry + (m.new_income || 0);
    var out = {
      id: m.id, status: m.status, note: m.note, version: m.version, new_income: m.new_income || 0,
      prev_balance: carry, total_income: total, paid: paid, unpaid: unpaid,
      current_balance: total - paid, projected_balance: total - paid - unpaid,
      expense_count: db.expenses.filter(function (e) { return e.month === m.id; }).length,
      card_tx_count: inMonth_(db.card_tx, m.id).length,
      missing_count: items.filter(function (i) { return i.amount === null; }).length
    };
    carry = total - paid;
    return out;
  });
}

// Đầu tư: lũy kế tính đến hết tháng đang xem
function investmentState_(db, current) {
  function upTo(d) { return !current || d.date.slice(0, 7) <= current; }
  var categories = db.inv_cats.map(function (c) {
    var items = db.inv_items.filter(function (i) { return i.cat_id === c.id; }).map(function (i) {
      var deps = db.inv_dep.filter(function (d) { return d.item_id === i.id; });
      var out = strip_(i);
      out.total = sum_(deps.filter(upTo));
      out.month_added = sum_(inMonth_(deps, current));
      out.deposit_count = deps.length;
      return out;
    });
    var cat = strip_(c);
    cat.items = items;
    cat.total = sum_(items, 'total');
    cat.month_added = sum_(items, 'month_added');
    return cat;
  });
  return {
    categories: categories, total: sum_(categories, 'total'), month_added: sum_(categories, 'month_added'),
    deposits: db.inv_dep.slice().sort(newest_).map(strip_)
  };
}

// Dữ liệu cho báo cáo: khoản chi (không gồm đầu tư) của 24 tháng đến tháng đang xem.
// Việc lọc kỳ và loại làm ở giao diện nên đổi bộ lọc không phải gọi server.
function summaryOf_(db, monthId) {
  var first = monthId;
  for (var n = 1; n < 24; n++) first = prevMonthId_(first);
  var spend = [];
  db.months.forEach(function (m) {
    if (m.id < first || m.id > monthId) return;
    monthExpenses_(db, m).forEach(function (r) {
      if (r.type !== 'invest' && r.amount) spend.push({ month: m.id, type: r.type, name: r.name, amount: r.amount, is_paid: r.is_paid });
    });
  });
  return { month: monthId, spend: spend };
}

function newest_(a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }

function buildState_(db, wanted) {
  var months = computeMonths_(db);
  var ids = months.map(function (m) { return m.id; });
  var current = ids.indexOf(wanted) !== -1 ? wanted : (ids[ids.length - 1] || '');
  var templates = db.templates.slice().sort(function (a, b) { return a.sort_order - b.sort_order; }).map(strip_);
  var cards = db.cards.map(function (c) {
    var all = db.card_tx.filter(function (t) { return t.card_id === c.id; });
    var out = strip_(c);
    out.monthly_total = sum_(inMonth_(all, current));
    out.tx_count = all.length;
    return out;
  });
  var raw = db.months.filter(function (m) { return m.id === current; })[0];
  return {
    months: months, month_id: current, templates: templates, cards: cards,
    expenses: raw ? monthExpenses_(db, raw) : [],
    card_tx: inMonth_(db.card_tx, current).sort(newest_).map(strip_),
    investment: investmentState_(db, current),
    summary: current ? summaryOf_(db, current) : null,
    notice: ''
  };
}

function strip_(row) {
  var out = {};
  Object.keys(row).forEach(function (k) { if (k !== '_row') out[k] = row[k]; });
  return out;
}
