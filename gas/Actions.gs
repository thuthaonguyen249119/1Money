// Mọi thao tác ghi. Mỗi hàm nhận (data, db); trả {month} nếu muốn đổi tháng đang xem.
function action_(fn) {
  return function (data, db) {
    try { return fn(data, db) || {}; }
    catch (err) {
      if (err instanceof InputError_) return fail_(err.code, err.message);
      throw err;
    }
  };
}
function newId_() { return Utilities.getUuid(); }
function nextOrder_(rows) { return rows.reduce(function (m, r) { return Math.max(m, r.sort_order || 0); }, 0) + 1; }

function expensesFromTemplates_(db, monthId) {
  var existing = db.expenses.filter(function (e) { return e.month === monthId; });
  var order = nextOrder_(existing);
  return db.templates.filter(function (t) {
    return t.is_selected && !existing.some(function (e) {
      return e.template_id === t.id || e.name.toLowerCase() === t.name.toLowerCase();
    });
  }).sort(function (a, b) { return a.sort_order - b.sort_order; }).map(function (t) {
    return {
      id: newId_(), month: monthId, template_id: t.id, name: t.name, type: t.is_fixed ? 'fixed' : 'variable',
      amount: t.is_fixed ? t.template_amount : null, is_paid: false, sort_order: order++, version: 1
    };
  });
}

function templateFields_(data, db, exceptId) {
  var name = text_(data.name, 'Tên khoản mẫu', true);
  assertUniqueName_(db.templates, name, exceptId);
  var fixed = data.is_fixed === true;
  return { name: name, is_selected: data.is_selected === true, is_fixed: fixed, template_amount: fixed ? amount_(data.template_amount, false) : null };
}

function expenseOf_(data, db) {
  var e = find_(db.expenses, data.id, 'khoản chi');
  assertMonthEditable_(db, e.month);
  checkVersion_(e, data.version);
  return e;
}

function cardTxFields_(data, db) {
  var card = find_(db.cards, data.card_id, 'thẻ');
  var date = date_(data.date);
  assertMonthOpen_(db, date.slice(0, 7));
  var amount = positive_(data.amount);
  return { date: date, card_id: card.id, description: text_(data.description, 'Nội dung', false), amount: amount };
}

function positive_(val) {
  var amount = amount_(val, false);
  if (!amount) reject_('INVALID_AMOUNT', 'Số tiền phải lớn hơn 0.');
  return amount;
}
function depositFields_(data, db) {
  var item = find_(db.inv_items, data.item_id, 'tên đầu tư');
  var date = date_(data.date);
  assertMonthOpen_(db, date.slice(0, 7));
  return { item_id: item.id, date: date, description: text_(data.description, 'Nội dung', false), amount: positive_(data.amount) };
}
function itemName_(data, db, catId, exceptId) {
  var name = text_(data.name, 'Tên đầu tư', true, 60);
  assertUniqueName_(db.inv_items.filter(function (i) { return i.cat_id === catId; }), name, exceptId);
  return name;
}
function itemDeposits_(db, itemId) { return db.inv_dep.filter(function (d) { return d.item_id === itemId; }); }
function removeItem_(db, item) {
  remove_('inv_dep', itemDeposits_(db, item.id));
  remove_('links', db.links.filter(function (l) { return l.ref_id === 'inv:' + item.id; }));
  remove_('inv_items', [item]);
}

function editTx_(table, fields) {
  return action_(function (data, db) {
    var tx = find_(db[table], data.id, 'giao dịch');
    assertMonthEditable_(db, tx.date.slice(0, 7));
    checkVersion_(tx, data.version);
    var f = fields(data, db);
    Object.keys(f).forEach(function (k) { tx[k] = f[k]; });
    update_(table, tx);
  });
}
function deleteTx_(table) {
  return action_(function (data, db) {
    var tx = find_(db[table], data.id, 'giao dịch');
    assertMonthEditable_(db, tx.date.slice(0, 7));
    checkVersion_(tx, data.version);
    remove_(table, [tx]);
  });
}
function addTx_(table, fields) {
  return action_(function (data, db) {
    var row = fields(data, db);
    row.id = newId_();
    row.version = 1;
    insert_(table, [row]);
  });
}

var ACTIONS = {
  // ---------- Nguồn tiền / tháng ----------
  month_create: action_(function (data, db) {
    var id = month_(data.month);
    if (db.months.some(function (m) { return m.id === id; })) reject_('DUPLICATE', 'Tháng ' + monthLabel_(id) + ' đã có.');
    if (db.months.some(function (m) { return m.id > id && m.status === 'locked'; })) {
      reject_('MONTH_LOCKED', 'Không thể chèn tháng đứng trước một tháng đã khóa.');
    }
    var row = { id: id, status: 'open', new_income: amount_(data.new_income, true) || 0, note: text_(data.note, 'Ghi chú', false, 300),
      ccq_value: null, card_paid: false, ccq_paid: false, version: 1 };
    insert_('expenses', expensesFromTemplates_(db, id));
    insert_('months', [row]);
    return { month: id };
  }),
  month_update: action_(function (data, db) {
    var m = find_(db.months, data.id, 'tháng');
    assertMonthEditable_(db, m.id);
    checkVersion_(m, data.version);
    m.new_income = amount_(data.new_income, true) || 0;
    m.note = text_(data.note, 'Ghi chú', false, 300);
    update_('months', m);
  }),
  month_set_status: action_(function (data, db) {
    var m = find_(db.months, data.id, 'tháng');
    checkVersion_(m, data.version);
    if (data.status === 'locked') {
      if (db.months.some(function (x) { return x.id < m.id && x.status !== 'locked'; })) reject_('ORDER', 'Hãy khóa các tháng cũ hơn trước.');
    } else if (data.status === 'open') {
      if (db.months.some(function (x) { return x.id > m.id && x.status === 'locked'; })) reject_('ORDER', 'Hãy mở khóa các tháng mới hơn trước.');
    } else reject_('INVALID_INPUT', 'Trạng thái không hợp lệ.');
    m.status = data.status;
    update_('months', m);
  }),
  // Xóa tháng: xóa mọi khoản chi và giao dịch thẻ của tháng; tiền đầu tư được giữ
  month_delete: action_(function (data, db) {
    var m = find_(db.months, data.id, 'tháng');
    assertMonthEditable_(db, m.id);
    checkVersion_(m, data.version);
    if (data.confirm !== m.id) reject_('CONFIRM_REQUIRED', 'Thiếu xác nhận xóa tháng.');
    if (db.months.some(function (x) { return x.id > m.id && x.status === 'locked'; })) {
      reject_('ORDER', 'Có tháng mới hơn đang khóa. Hãy mở khóa trước khi xóa tháng này.');
    }
    remove_('expenses', db.expenses.filter(function (e) { return e.month === m.id; }));
    remove_('card_tx', inMonth_(db.card_tx, m.id));
    remove_('links', db.links.filter(function (l) { return l.month === m.id && l.ref_id.indexOf('card:') === 0; }));
    remove_('months', [m]);
    var rest = db.months.filter(function (x) { return x.id !== m.id; }).map(function (x) { return x.id; }).sort();
    return { month: rest[rest.length - 1] || '' };
  }),

  // ---------- Khoản mẫu ----------
  template_add: action_(function (data, db) {
    var row = templateFields_(data, db, '');
    row.id = newId_(); row.sort_order = nextOrder_(db.templates); row.version = 1;
    insert_('templates', [row]);
  }),
  template_update: action_(function (data, db) {
    var t = find_(db.templates, data.id, 'khoản mẫu');
    checkVersion_(t, data.version);
    var f = templateFields_(data, db, t.id);
    Object.keys(f).forEach(function (k) { t[k] = f[k]; });
    update_('templates', t);
  }),
  template_delete: action_(function (data, db) {
    var t = find_(db.templates, data.id, 'khoản mẫu');
    checkVersion_(t, data.version);
    remove_('templates', [t]);
  }),

  // ---------- Chi tiêu ----------
  expense_sync_templates: action_(function (data, db) {
    var m = find_(db.months, data.month, 'tháng');
    assertMonthEditable_(db, m.id);
    insert_('expenses', expensesFromTemplates_(db, m.id));
  }),
  expense_add: action_(function (data, db) {
    var m = find_(db.months, data.month, 'tháng');
    assertMonthEditable_(db, m.id);
    if (['fixed', 'variable', 'adhoc'].indexOf(data.type) === -1) reject_('INVALID_INPUT', 'Loại khoản chi không hợp lệ.');
    insert_('expenses', [{ id: newId_(), month: m.id, template_id: '', name: text_(data.name, 'Tên khoản chi', true), type: data.type,
      amount: amount_(data.amount, true), is_paid: false,
      sort_order: nextOrder_(db.expenses.filter(function (e) { return e.month === m.id; })), version: 1 }]);
  }),
  expense_update: action_(function (data, db) {
    var e = expenseOf_(data, db);
    if (e.type === 'invest' || ['fixed', 'variable', 'adhoc'].indexOf(data.type) === -1) reject_('INVALID_INPUT', 'Loại khoản chi không hợp lệ.');
    e.name = text_(data.name, 'Tên khoản chi', true);
    e.type = data.type;
    e.amount = amount_(data.amount, true);
    if (e.amount === null) e.is_paid = false;
    update_('expenses', e);
  }),
  // Tick đã trả, gửi gộp nhiều dòng. Ghi trạng thái tuyệt đối (gửi lại không sai) và không tăng version.
  paid_batch: action_(function (data, db) {
    if (!Array.isArray(data.items) || !data.items.length || data.items.length > 200) reject_('INVALID_INPUT', 'Danh sách tick không hợp lệ.');
    var latest = {};
    data.items.forEach(function (it) { latest[it.month + '|' + it.id] = it; });
    var skipped = 0;
    Object.keys(latest).forEach(function (key) {
      var it = latest[key], paid = it.is_paid === true;
      var linked = /^(card|inv):/.test(String(it.id));
      var month = db.months.filter(function (m) { return m.id === it.month; })[0];
      if (!month || month.status === 'locked') { skipped++; return; }
      var target = (linked ? monthExpenses_(db, month) : db.expenses.filter(function (e) { return e.month === month.id; }))
        .filter(function (r) { return r.id === it.id; })[0];
      // Chỉ tick trả khi số tiền trên máy khớp số tiền trên server
      if (!target || (paid && (target.amount === null || target.amount !== it.amount))) { skipped++; return; }
      if (!linked) { target.is_paid = paid; write_('expenses', target); return; }
      var link = linkOf_(db, month.id, it.id);
      if (link) { link.is_paid = paid; write_('links', link); }
      else insert_('links', [{ id: newId_(), month: month.id, ref_id: it.id, is_paid: paid, version: 1 }]);
    });
    return skipped ? { notice: skipped + ' khoản chưa được tick vì dữ liệu đã thay đổi hoặc tháng đã khóa. Hãy kiểm tra lại.' } : {};
  }),
  expense_delete: action_(function (data, db) { remove_('expenses', [expenseOf_(data, db)]); }),

  // ---------- Thẻ tín dụng ----------
  card_add: action_(function (data, db) {
    var name = text_(data.name, 'Tên thẻ', true, 60);
    assertUniqueName_(db.cards, name, '');
    insert_('cards', [{ id: newId_(), name: name, note_limit: text_(data.note_limit, 'Hạn mức/ngày sao kê', false), is_active: true, version: 1 }]);
  }),
  card_update: action_(function (data, db) {
    var c = find_(db.cards, data.id, 'thẻ');
    checkVersion_(c, data.version);
    var name = text_(data.name, 'Tên thẻ', true, 60);
    assertUniqueName_(db.cards, name, c.id);
    c.name = name;
    c.note_limit = text_(data.note_limit, 'Hạn mức/ngày sao kê', false);
    c.is_active = data.is_active !== false;
    update_('cards', c);
  }),
  // Xóa thẻ cùng toàn bộ giao dịch của thẻ; không cho xóa nếu đụng tới tháng đã khóa
  card_delete: action_(function (data, db) {
    var c = find_(db.cards, data.id, 'thẻ');
    checkVersion_(c, data.version);
    if (data.confirm !== c.id) reject_('CONFIRM_REQUIRED', 'Thiếu xác nhận xóa thẻ.');
    var tx = db.card_tx.filter(function (t) { return t.card_id === c.id; });
    tx.forEach(function (t) { assertMonthEditable_(db, t.date.slice(0, 7)); });
    remove_('card_tx', tx);
    remove_('links', db.links.filter(function (l) { return l.ref_id === 'card:' + c.id; }));
    remove_('cards', [c]);
  }),
  card_tx_add: addTx_('card_tx', cardTxFields_),
  card_tx_update: editTx_('card_tx', cardTxFields_),
  card_tx_delete: deleteTx_('card_tx'),

  // ---------- Đầu tư: Danh mục > Tên đầu tư > Lần nạp ----------
  cat_add: action_(function (data, db) {
    var name = text_(data.name, 'Tên danh mục', true, 60);
    assertUniqueName_(db.inv_cats, name, '');
    insert_('inv_cats', [{ id: newId_(), name: name, version: 1 }]);
  }),
  cat_update: action_(function (data, db) {
    var c = find_(db.inv_cats, data.id, 'danh mục');
    checkVersion_(c, data.version);
    var name = text_(data.name, 'Tên danh mục', true, 60);
    assertUniqueName_(db.inv_cats, name, c.id);
    c.name = name;
    update_('inv_cats', c);
  }),
  cat_delete: action_(function (data, db) {
    var c = find_(db.inv_cats, data.id, 'danh mục');
    checkVersion_(c, data.version);
    if (db.inv_items.some(function (i) { return i.cat_id === c.id; })) reject_('NOT_EMPTY', 'Hãy xóa hoặc tất toán các tên đầu tư trong danh mục trước.');
    remove_('inv_cats', [c]);
  }),
  item_add: action_(function (data, db) {
    var cat = find_(db.inv_cats, data.cat_id, 'danh mục');
    var item = { id: newId_(), cat_id: cat.id, name: itemName_(data, db, cat.id, ''), version: 1 };
    var deposit = null;
    if (amount_(data.amount, true)) {
      db.inv_items.push(item);
      deposit = depositFields_({ item_id: item.id, date: data.date, amount: data.amount }, db);
      deposit.id = newId_(); deposit.version = 1;
    }
    insert_('inv_items', [item]);
    if (deposit) insert_('inv_dep', [deposit]);
  }),
  item_update: action_(function (data, db) {
    var i = find_(db.inv_items, data.id, 'tên đầu tư');
    checkVersion_(i, data.version);
    var cat = find_(db.inv_cats, data.cat_id, 'danh mục');
    i.name = itemName_(data, db, cat.id, i.id);
    i.cat_id = cat.id;
    update_('inv_items', i);
  }),
  // Xóa (nhập nhầm): xóa cả các lần nạp, tiền được trả lại nguồn; không áp dụng nếu đụng tháng đã khóa
  item_delete: action_(function (data, db) {
    var i = find_(db.inv_items, data.id, 'tên đầu tư');
    checkVersion_(i, data.version);
    if (data.confirm !== i.id) reject_('CONFIRM_REQUIRED', 'Thiếu xác nhận xóa.');
    itemDeposits_(db, i.id).forEach(function (d) { assertMonthEditable_(db, d.date.slice(0, 7)); });
    removeItem_(db, i);
  }),
  // Tất toán: xóa sạch dữ liệu đầu tư; Chi tiêu các tháng được chốt lại thành khoản thường để số dư không đổi
  item_settle: action_(function (data, db) {
    var i = find_(db.inv_items, data.id, 'tên đầu tư');
    checkVersion_(i, data.version);
    if (data.confirm !== i.id) reject_('CONFIRM_REQUIRED', 'Thiếu xác nhận tất toán.');
    var kept = [];
    db.months.forEach(function (m) {
      var row = monthExpenses_(db, m).filter(function (r) { return r.id === 'inv:' + i.id; })[0];
      if (!row) return;
      kept.push({ id: newId_(), month: m.id, template_id: '', name: 'Đã tất toán: ' + i.name, type: 'invest', amount: row.amount,
        is_paid: row.is_paid, sort_order: nextOrder_(db.expenses.filter(function (e) { return e.month === m.id; })), version: 1 });
    });
    insert_('expenses', kept);
    removeItem_(db, i);
  }),
  dep_add: addTx_('inv_dep', depositFields_),
  dep_update: editTx_('inv_dep', depositFields_),
  dep_delete: deleteTx_('inv_dep')
};

// Số tiền thẻ thay đổi thì bỏ tick "đã trả", tránh tính là đã trả số tiền mới
function syncLinkedTicks_(before, after) {
  var changed = [];
  after.links.forEach(function (l) {
    if (!l.is_paid || l.ref_id.indexOf('card:') !== 0) return;
    var cardId = l.ref_id.slice(5);
    if (cardTotal_(before, l.month, cardId) === cardTotal_(after, l.month, cardId)) return;
    l.is_paid = false;
    update_('links', l);
    var card = after.cards.filter(function (c) { return c.id === cardId; })[0];
    changed.push((card ? card.name : 'Thẻ') + ' ' + monthLabel_(l.month));
  });
  return changed.length ? 'Số tiền thẻ đã đổi nên đã bỏ tick đã trả: ' + changed.join(', ') + '.' : '';
}
