(function () {
  var F = window.Format, Api = window.ApiClient;
  var PIN_KEY = '1money_pin_hash', PIN_FAIL_KEY = '1money_pin_fails', PIN_MAX_FAILS = 5;
  var TYPES = { fixed: 'Cố định', variable: 'Không cố định', linked: 'Liên kết', adhoc: 'Phát sinh' };
  var data = null, tab = 'expenses', email = '', pinMode = 'unlock', busy = false, unlocked = false;
  var $ = function (id) { return document.getElementById(id); };

  // Tạo phần tử DOM; dữ liệu người dùng luôn đi qua text node, không dùng innerHTML
  function el(tag, props) {
    var n = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k.indexOf('on') === 0) n.addEventListener(k.slice(2), props[k]);
      else if (k in n) n[k] = props[k];
      else n.setAttribute(k, props[k]);
    });
    [].slice.call(arguments, 2).flat(Infinity).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.append(c); });
    return n;
  }
  function card(title) { return el('section', { className: 'glass card' }, title ? el('h2', {}, title) : null, [].slice.call(arguments, 1)); }
  function btn(label, onclick, cls) { return el('button', { type: 'button', className: cls || '', onclick: onclick }, label); }
  function note(text) { return el('p', { className: 'sub' }, text); }
  function kpi(label, value) { return el('div', { className: 'kpi' + (value < 0 ? ' negative' : '') }, el('span', {}, label), el('b', {}, F.vnd(value))); }
  function row(opts) {
    return el('div', { className: 'row ' + (opts.cls || '') },
      opts.lead || null,
      el('div', { className: 'main' }, el('div', { className: 'name' }, opts.name), opts.meta ? el('div', { className: 'meta' }, opts.meta) : null),
      opts.money !== undefined ? el('div', { className: 'money' }, opts.money) : null,
      opts.action || null);
  }
  function editBtn(onclick) { var b = btn('✎', onclick, 'icon-btn editable'); b.setAttribute('aria-label', 'Sửa'); return b; }

  function currentMonth() { return data.months.filter(function (m) { return m.id === data.month_id; })[0]; }
  function isLocked(id) { return data.months.some(function (m) { return m.id === (id || data.month_id) && m.status === 'locked'; }); }
  function guard(fn) {
    return function () { if (isLocked()) return toast('Tháng ' + F.month(data.month_id) + ' đã khóa. Mở khóa ở tab Nguồn tiền nếu cần sửa.', true); fn(); };
  }

  var toastTimer;
  function toast(msg, isError) {
    var t = $('toast');
    t.textContent = msg; t.className = 'toast' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 4500);
  }

  // Gửi thao tác, nhận lại toàn bộ trạng thái đã tính từ server
  async function send(action, payload, requestId) {
    if (busy) return false;
    busy = true; document.body.style.cursor = 'progress';
    if (action !== 'state_get') toast('Đang lưu...');
    var body = Object.assign({ view_month: data && data.month_id }, payload || {});
    var res = await Api.call(action, body, requestId);
    busy = false; document.body.style.cursor = '';
    if (!res.ok) {
      var code = res.error.code;
      if (/^SESSION_|^UNAUTHORIZED/.test(code)) { Api.setToken(''); showLogin(res.error.message); return false; }
      toast(res.error.message, true);
      if (code === 'CONFLICT' || code === 'NOT_FOUND') { await send('state_get', { month: data && data.month_id }); toast(res.error.message, true); }
      else render();
      return false;
    }
    data = res.data;
    $('toast').classList.add('hidden');
    if (data.notice) toast(data.notice);
    else if (action !== 'state_get') toast('Đã lưu.');
    render();
    return true;
  }

  // ---------- Modal biểu mẫu ----------
  function closeModal() { $('modal').classList.add('hidden'); $('modal').textContent = ''; }
  function form(title, fields, onSave, onDelete, deleteText) {
    var inputs = {}, requestId = '', lastBody = '';
    var body = fields.map(function (f) {
      var input;
      if (f.type === 'select') {
        input = el('select', {}, f.options.map(function (o) { return el('option', { value: o[0] }, o[1]); }));
        input.value = f.value || f.options[0][0];
      } else if (f.type === 'checkbox') {
        input = el('input', { type: 'checkbox', checked: !!f.value });
        inputs[f.key] = { input: input, f: f };
        return el('label', { className: 'inline-check' }, input, f.label);
      } else if (f.type === 'money') {
        input = el('input', { type: 'text', inputMode: 'numeric', placeholder: 'Ví dụ: 1.000.000', value: F.dots(f.value) });
        input.addEventListener('input', function () { input.value = F.dots(input.value); });
      } else {
        input = el('input', { type: f.type || 'text', value: f.value || '' });
      }
      inputs[f.key] = { input: input, f: f };
      return el('label', { className: 'field' }, el('span', {}, f.label), input);
    });
    function values() {
      var out = {};
      Object.keys(inputs).forEach(function (k) {
        var i = inputs[k];
        out[k] = i.f.type === 'checkbox' ? i.input.checked : i.f.type === 'money' ? F.parse(i.input.value) : i.input.value;
      });
      return out;
    }
    var node = el('form', { className: 'modal', onsubmit: async function (ev) {
      ev.preventDefault();
      var v = values(), key = JSON.stringify(v);
      if (key !== lastBody) { lastBody = key; requestId = Api.newRequestId(); }
      if (await onSave(v, requestId)) closeModal();
    } }, el('h3', {}, title), body,
      el('div', { className: 'btn-row' }, btn('Hủy', closeModal), el('button', { type: 'submit', className: 'btn-primary' }, 'Lưu')),
      onDelete ? el('div', { className: 'btn-row', style: 'margin-top:10px' }, btn(deleteText || 'Xóa', async function () {
        if (window.confirm((deleteText || 'Xóa') + '? Không hoàn tác được.') && await onDelete()) closeModal();
      }, 'btn-danger')) : null);
    $('modal').textContent = '';
    $('modal').append(node);
    $('modal').classList.remove('hidden');
  }

  function today() {
    var d = new Date(), t = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return t.slice(0, 7) === data.month_id ? t : data.month_id + '-01';
  }
  function nextMonthId() {
    var last = data.months.length ? data.months[data.months.length - 1].id : '';
    if (!last) return today_();
    var y = +last.slice(0, 4), m = +last.slice(5) + 1;
    if (m > 12) { m = 1; y++; }
    return y + '-' + String(m).padStart(2, '0');
  }
  function today_() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }

  function newMonthForm() {
    form('Thêm tháng mới', [
      { key: 'month', label: 'Tháng', type: 'month', value: nextMonthId() },
      { key: 'new_income', label: 'Nguồn tiền mới (₫)', type: 'money' },
      { key: 'note', label: 'Ghi chú' }
    ], function (v, rid) { return send('month_create', v, rid); });
  }

  // ---------- Chi tiêu ----------
  function expenseForm(e) {
    var fields = [
      { key: 'name', label: 'Tên khoản chi', value: e && e.name },
      { key: 'type', label: 'Loại', type: 'select', value: e ? e.type : 'adhoc', options: [['adhoc', 'Phát sinh'], ['fixed', 'Cố định'], ['variable', 'Không cố định']] },
      { key: 'amount', label: 'Số tiền (₫) — để trống nếu chưa biết', type: 'money', value: e && e.amount }
    ];
    form(e ? 'Sửa khoản chi' : 'Thêm khoản chi', fields, function (v, rid) {
      return e ? send('expense_update', Object.assign(v, { id: e.id, version: e.version }), rid)
        : send('expense_add', Object.assign(v, { month: data.month_id }), rid);
    }, e ? function () { return send('expense_delete', { id: e.id, version: e.version }); } : null);
  }

  function viewExpenses() {
    var m = currentMonth(), locked = isLocked();
    var list = data.expenses.map(function (e) {
      var box = el('input', { type: 'checkbox', checked: e.is_paid, disabled: locked, 'aria-label': 'Đã trả: ' + e.name, onchange: function () {
        if (box.checked && e.amount === null) { box.checked = false; return expenseForm(e); }
        send('expense_set_paid', { id: e.id, month: data.month_id, version: e.version, is_paid: box.checked });
      } });
      var money = e.amount === null ? btn('Chưa nhập', guard(function () { expenseForm(e); }), 'missing') : F.vnd(e.amount);
      return row({ cls: e.is_paid ? 'paid' : '', lead: el('label', { className: 'check' }, box), name: e.name, meta: TYPES[e.type], money: money,
        action: e.type === 'linked' ? btn('›', function () { go(e.id === 'link_card' ? 'cards' : 'invest'); }, 'icon-btn') : editBtn(guard(function () { expenseForm(e); })) });
    });
    return [
      card(null, el('div', { className: 'kpis' }, kpi('Tổng nguồn tiền', m.total_income), kpi('Dư tháng trước', m.prev_balance),
        kpi('Đã trả', m.paid), kpi('Còn phải trả', m.unpaid), kpi('Số dư hiện tại', m.current_balance), kpi('Dự kiến còn', m.projected_balance)),
        m.missing_count ? el('p', { className: 'sub', style: 'margin-top:10px' }, m.missing_count + ' khoản chưa nhập số tiền nên chưa được tính.') : null),
      el('div', { className: 'btn-row' }, btn('+ Khoản chi', guard(function () { expenseForm(); }), 'btn-primary editable'),
        btn('Lấy khoản mẫu', guard(function () { send('expense_sync_templates', { month: data.month_id }); }), 'editable')),
      card('Khoản chi tháng ' + F.month(m.id), list.length ? el('div', { className: 'editable' }, list) : note('Chưa có khoản chi nào.'))
    ];
  }

  // ---------- Nguồn tiền ----------
  function monthForm(m) {
    var latest = m.id === data.months[data.months.length - 1].id;
    form('Tháng ' + F.month(m.id), [
      { key: 'new_income', label: 'Nguồn tiền mới (₫)', type: 'money', value: m.new_income },
      { key: 'note', label: 'Ghi chú', value: m.note }
    ], function (v, rid) { return send('month_update', Object.assign(v, { id: m.id, version: m.version }), rid); },
      latest ? function () { return send('month_delete', { id: m.id, version: m.version, confirm: m.id }); } : null,
      'Xóa tháng và các khoản chi của tháng');
  }
  function viewIncomes() {
    return [card('Nguồn tiền theo tháng', data.months.slice().reverse().map(function (m) {
      var locked = m.status === 'locked';
      return el('div', { className: 'row', style: 'flex-wrap:wrap' },
        el('div', { className: 'main' }, el('div', { className: 'name' }, el('b', {}, F.month(m.id)), locked ? ' · 🔒 Đã khóa' : ' · Đang mở'),
          el('div', { className: 'meta' }, 'Dư tháng trước ' + F.vnd(m.prev_balance) + ' + mới ' + F.vnd(m.new_income)),
          m.note ? el('div', { className: 'meta' }, m.note) : null),
        el('div', { className: 'money' }, F.vnd(m.total_income)),
        el('div', { className: 'btn-row', style: 'width:100%' },
          btn('Sửa', function () { if (locked) return toast('Tháng đã khóa, không thể sửa.', true); monthForm(m); }),
          btn(locked ? 'Mở khóa' : 'Khóa sổ', function () {
            if (window.confirm((locked ? 'Mở khóa' : 'Khóa sổ') + ' tháng ' + F.month(m.id) + '?')) send('month_set_status', { id: m.id, version: m.version, status: locked ? 'open' : 'locked' });
          })));
    }))];
  }

  // ---------- Thẻ tín dụng ----------
  function cardForm(c) {
    var fields = [{ key: 'name', label: 'Tên thẻ (không nhập số thẻ)', value: c && c.name }, { key: 'note_limit', label: 'Hạn mức / ngày sao kê', value: c && c.note_limit }];
    if (c) fields.push({ key: 'is_active', label: 'Đang sử dụng', type: 'checkbox', value: c.is_active });
    form(c ? 'Sửa thẻ' : 'Thêm thẻ', fields, function (v, rid) {
      return c ? send('card_update', Object.assign(v, { id: c.id, version: c.version }), rid) : send('card_add', v, rid);
    }, c && !c.tx_count ? function () { return send('card_delete', { id: c.id, version: c.version }); } : null);
  }
  function cardTxForm(t) {
    var options = data.cards.filter(function (c) { return c.is_active || (t && t.card_id === c.id); }).map(function (c) { return [c.id, c.name]; });
    if (!options.length) return toast('Hãy thêm thẻ trước.', true);
    form(t ? 'Sửa giao dịch thẻ' : 'Quẹt thẻ', [
      { key: 'date', label: 'Ngày', type: 'date', value: t ? t.date : today() },
      { key: 'card_id', label: 'Thẻ', type: 'select', value: t && t.card_id, options: options },
      { key: 'description', label: 'Nội dung', value: t && t.description },
      { key: 'amount', label: 'Số tiền (₫)', type: 'money', value: t && t.amount }
    ], function (v, rid) {
      return t ? send('card_tx_update', Object.assign(v, { id: t.id, version: t.version }), rid) : send('card_tx_add', v, rid);
    }, t ? function () { return send('card_tx_delete', { id: t.id, version: t.version }); } : null);
  }
  function viewCards() {
    var names = {};
    data.cards.forEach(function (c) { names[c.id] = c.name; });
    var total = data.cards.reduce(function (s, c) { return s + c.monthly_total; }, 0);
    return [
      card(null, el('div', { className: 'kpis' }, kpi('Tổng chi thẻ tháng ' + F.month(data.month_id), total))),
      el('div', { className: 'btn-row' }, btn('+ Giao dịch', guard(function () { cardTxForm(); }), 'btn-primary editable'), btn('+ Thẻ mới', function () { cardForm(); })),
      card('Danh sách thẻ', data.cards.length ? data.cards.map(function (c) {
        return row({ name: c.name + (c.is_active ? '' : ' (ngừng dùng)'), meta: c.note_limit, money: F.vnd(c.monthly_total), action: btn('✎', function () { cardForm(c); }, 'icon-btn') });
      }) : note('Chưa có thẻ nào.')),
      card('Nhật ký quẹt thẻ', data.card_tx.length ? el('div', { className: 'editable' }, data.card_tx.map(function (t) {
        return row({ name: t.description || names[t.card_id], meta: F.date(t.date) + ' · ' + names[t.card_id], money: F.vnd(t.amount), action: editBtn(guard(function () { cardTxForm(t); })) });
      })) : note('Tháng này chưa có giao dịch.'))
    ];
  }

  // ---------- Đầu tư ----------
  function invTxForm(t) {
    form(t ? 'Sửa giao dịch đầu tư' : 'Thêm giao dịch đầu tư', [
      { key: 'date', label: 'Ngày', type: 'date', value: t ? t.date : today() },
      { key: 'sub_category', label: 'Danh mục', type: 'select', value: t && t.sub_category, options: data.sub_categories.map(function (s) { return [s.name, (s.parent === 'ccq' ? 'Chứng chỉ quỹ' : 'Tiền tiết kiệm') + ' › ' + s.name]; }) },
      { key: 'description', label: 'Nội dung', value: t && t.description },
      { key: 'amount', label: 'Số tiền (₫)', type: 'money', value: t && t.amount }
    ], function (v, rid) {
      return t ? send('inv_tx_update', Object.assign(v, { id: t.id, version: t.version }), rid) : send('inv_tx_add', v, rid);
    }, t ? function () { return send('inv_tx_delete', { id: t.id, version: t.version }); } : null);
  }
  function viewInvest() {
    var inv = data.investment, m = currentMonth();
    var history = data.ccq_history;
    var now = history.filter(function (h) { return h.month === data.month_id; })[0];
    function group(parent, title, total) {
      return [row({ name: el('b', {}, title), money: el('b', {}, F.vnd(total)) })].concat(inv.by_sub.filter(function (s) { return s.parent === parent; }).map(function (s) {
        return row({ name: '— ' + s.name, money: F.vnd(s.amount) });
      }));
    }
    return [
      card('Phân bổ tháng ' + F.month(data.month_id), group('ccq', 'Chứng chỉ quỹ', inv.ccq), group('savings', 'Tiền tiết kiệm', inv.savings),
        row({ name: 'Từ Chi tiêu', meta: 'Khoản có chữ "Đầu tư" · đã trả ' + F.vnd(inv.from_expenses_paid), money: F.vnd(inv.from_expenses) })),
      el('div', { className: 'btn-row' }, btn('+ Giao dịch', guard(function () { invTxForm(); }), 'btn-primary editable'),
        btn('Nhập giá trị CCQ', guard(function () {
          form('Tổng giá trị CCQ cuối tháng ' + F.month(m.id), [{ key: 'value', label: 'Giá trị (₫)', type: 'money', value: now.total_ccq_value }],
            function (v, rid) { return send('ccq_set_value', { id: m.id, version: m.version, value: v.value }, rid); });
        }), 'editable')),
      card('Theo dõi CCQ hàng tháng', el('div', { className: 'table-wrap' }, el('table', {},
        el('tr', {}, ['Tháng', 'Giá trị', 'Mua thêm', 'Chênh lệch', '%'].map(function (h) { return el('th', {}, h); })),
        history.slice().reverse().map(function (h) {
          var cls = h.diff_amount > 0 ? 'good' : h.diff_amount < 0 ? 'bad' : '';
          return el('tr', {}, el('td', {}, F.month(h.month)), el('td', {}, h.total_ccq_value === null ? '—' : F.short(h.total_ccq_value)), el('td', {}, F.short(h.added_in_month)),
            el('td', { className: cls }, h.diff_amount === null ? '—' : (h.diff_amount > 0 ? '+' : '') + F.short(h.diff_amount)), el('td', { className: cls }, F.pct(h.growth_pct)));
        })))),
      card('Nhật ký đầu tư', data.inv_tx.length ? el('div', { className: 'editable' }, data.inv_tx.map(function (t) {
        return row({ name: t.description || t.sub_category, meta: F.date(t.date) + ' · ' + t.sub_category, money: F.vnd(t.amount), action: editBtn(guard(function () { invTxForm(t); })) });
      })) : note('Tháng này chưa có giao dịch.'))
    ];
  }

  // ---------- Summary ----------
  function viewSummary() {
    var s = data.summary, a = F.month(s.month), b = F.month(s.previous_month);
    function table(rows) {
      return el('div', { className: 'table-wrap' }, el('table', {},
        el('tr', {}, ['Chỉ số', a, b, 'Chênh lệch / %'].map(function (h) { return el('th', {}, h); })),
        rows.map(function (r) {
          function v(x) { return x === null ? '—' : (x < 0 ? '-' : '') + F.dots(Math.abs(x)); }
          return el('tr', {}, el('td', {}, r.label), el('td', {}, v(r.current)), el('td', {}, v(r.previous)),
            el('td', {}, r.diff === null ? '—' : (r.diff > 0 ? '+' : '') + v(r.diff), el('br'), F.pct(r.pct)));
        })));
    }
    var overview = s.overview.filter(function (r) { return ['Tổng nguồn tiền', 'Đã trả', 'Còn phải trả', 'Số dư hiện tại', 'Dự kiến còn'].indexOf(r.label) !== -1; });
    return [
      s.previous_exists ? null : el('div', { className: 'banner' }, 'Chưa có dữ liệu tháng ' + b + ', kỳ trước được tính là 0.'),
      card('Tổng quan (₫)', table(s.overview)),
      card('1. So sánh tổng quan tài chính', window.Charts.grouped(overview, a, b)),
      card('Chi tiêu theo loại (₫)', table(s.types)),
      card('2. So sánh cơ cấu chi tiêu', window.Charts.grouped(s.types, a, b)),
      card('3. Tỷ trọng chi tiêu tháng ' + a, window.Charts.pie(s.types)),
      card('Đầu tư (₫)', table(s.investments)),
      card('4. So sánh danh mục đầu tư & giá trị CCQ', window.Charts.grouped(s.investments, a, b))
    ];
  }

  // ---------- Khoản mẫu & cài đặt ----------
  function templateForm(t) {
    form(t ? 'Sửa khoản mẫu' : 'Thêm khoản mẫu', [
      { key: 'name', label: 'Tên khoản', value: t && t.name },
      { key: 'is_selected', label: 'Chọn (đưa vào tháng mới)', type: 'checkbox', value: t ? t.is_selected : true },
      { key: 'is_fixed', label: 'Cố định (dùng số tiền mẫu)', type: 'checkbox', value: t && t.is_fixed },
      { key: 'template_amount', label: 'Số tiền mẫu (₫) — cho khoản cố định', type: 'money', value: t && t.template_amount }
    ], function (v, rid) {
      return t ? send('template_update', Object.assign(v, { id: t.id, version: t.version }), rid) : send('template_add', v, rid);
    }, t ? function () { return send('template_delete', { id: t.id, version: t.version }); } : null);
  }
  function viewMore() {
    return [
      card('Khoản mẫu', note('Khoản được chọn sẽ tự xuất hiện khi tạo tháng mới.'),
        data.templates.map(function (t) {
          var box = el('input', { type: 'checkbox', checked: t.is_selected, 'aria-label': 'Chọn: ' + t.name, onchange: function () {
            send('template_update', Object.assign({}, t, { is_selected: box.checked }));
          } });
          return row({ lead: el('label', { className: 'check' }, box), name: t.name, meta: t.is_fixed ? 'Cố định' : 'Không cố định', money: t.is_fixed ? F.vnd(t.template_amount) : '—', action: btn('✎', function () { templateForm(t); }, 'icon-btn') });
        }),
        el('div', { className: 'btn-row', style: 'margin-top:10px' }, btn('+ Khoản mẫu', function () { templateForm(); }, 'btn-primary'))),
      card('Cài đặt', note('Tài khoản: ' + email),
        el('div', { className: 'stack', style: 'margin-top:12px' },
          btn('💾 Sao lưu dữ liệu lên Drive', async function (ev) {
            var b = ev.currentTarget; b.disabled = true; toast('Đang sao lưu...');
            var res = await Api.call('backup_create', {});
            b.disabled = false;
            toast(res.ok ? 'Đã lưu "' + res.data.file_name + '" vào thư mục ' + res.data.folder_name + '.' : 'Lỗi sao lưu: ' + res.error.message, !res.ok);
          }),
          btn('Đổi mã PIN', function () { showPin('setup'); }),
          btn('Đăng xuất', logout, 'btn-danger')))
    ];
  }

  var VIEWS = { expenses: viewExpenses, incomes: viewIncomes, cards: viewCards, invest: viewInvest, summary: viewSummary, more: viewMore };
  function render() {
    if (!data || !unlocked) return;
    var select = $('month-select');
    select.textContent = '';
    data.months.slice().reverse().forEach(function (m) { select.append(el('option', { value: m.id }, F.month(m.id) + (m.status === 'locked' ? ' 🔒' : ''))); });
    select.value = data.month_id;
    select.classList.toggle('hidden', !data.months.length);
    document.querySelectorAll('.nav button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === tab); });
    var view = $('view');
    view.textContent = '';
    var lockedView = isLocked() && ['expenses', 'cards', 'invest'].indexOf(tab) !== -1;
    view.className = 'stack' + (lockedView ? ' locked' : '');
    if (!data.month_id && tab !== 'more' && !(tab === 'cards')) {
      view.append(card('Bắt đầu', note('Chưa có tháng nào. Bạn có thể khai báo khoản mẫu ở mục Thêm trước, rồi tạo tháng đầu tiên.'),
        el('div', { className: 'btn-row', style: 'margin-top:12px' }, btn('+ Tạo tháng', newMonthForm, 'btn-primary'))));
      return;
    }
    if (!data.month_id && tab === 'cards') {
      view.append(card('Thẻ tín dụng', data.cards.map(function (c) { return row({ name: c.name, meta: c.note_limit, action: btn('✎', function () { cardForm(c); }, 'icon-btn') }); }),
        el('div', { className: 'btn-row' }, btn('+ Thẻ mới', function () { cardForm(); }, 'btn-primary'))));
      return;
    }
    if (lockedView) view.append(el('div', { className: 'banner' }, '🔒 Tháng ' + F.month(data.month_id) + ' đã khóa — chỉ xem.'));
    view.append.apply(view, VIEWS[tab]().filter(Boolean));
  }
  function go(name) { tab = name; render(); window.scrollTo(0, 0); }

  // ---------- Đăng nhập & PIN ----------
  function screen(auth) { $('auth-screen').classList.toggle('hidden', !auth); $('app-screen').classList.toggle('hidden', auth); }
  function showLogin(msg) {
    unlocked = false; data = null; closeModal(); screen(true);
    $('pin-box').classList.add('hidden'); $('google-btn').classList.remove('hidden');
    $('auth-status').textContent = msg || 'Vui lòng đăng nhập Google.';
  }
  function showPin(mode) {
    pinMode = mode; unlocked = false; screen(true);
    $('google-btn').classList.add('hidden'); $('pin-box').classList.remove('hidden');
    $('pin-input').value = '';
    $('auth-status').textContent = 'Tài khoản: ' + email;
    $('pin-prompt').textContent = mode === 'setup' ? 'Đặt mã PIN 6 chữ số để khóa nhanh app trên máy này.' : 'Nhập mã PIN để mở khóa.';
    $('pin-input').focus();
  }
  async function sha256(text) {
    if (!(window.crypto && window.crypto.subtle)) return null;
    var hash = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  async function unlockApp() {
    unlocked = true; screen(false);
    $('view').textContent = '';
    $('view').append(note('Đang tải dữ liệu...'));
    if (!await send('state_get', { month: today_() }) && unlocked) {
      $('view').textContent = '';
      $('view').append(card('Không tải được dữ liệu', el('div', { className: 'btn-row' }, btn('Thử lại', unlockApp, 'btn-primary'), btn('Đăng xuất', logout))));
    }
  }
  async function logout() {
    await Api.call('auth_logout', {});
    Api.setToken(''); localStorage.removeItem(PIN_KEY); localStorage.removeItem(PIN_FAIL_KEY);
    showLogin('Đã đăng xuất.');
  }
  $('pin-box').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var val = $('pin-input').value.trim();
    if (!/^\d{6}$/.test(val)) { $('auth-status').textContent = 'Mã PIN phải gồm đúng 6 chữ số.'; return; }
    var h = await sha256(val);
    if (!h) { $('auth-status').textContent = 'Trình duyệt không hỗ trợ mã hóa PIN. Hãy mở app qua HTTPS.'; return; }
    if (pinMode === 'setup') localStorage.setItem(PIN_KEY, h);
    else if (h !== localStorage.getItem(PIN_KEY)) {
      var fails = Number(localStorage.getItem(PIN_FAIL_KEY) || 0) + 1;
      localStorage.setItem(PIN_FAIL_KEY, String(fails));
      $('pin-input').value = '';
      if (fails >= PIN_MAX_FAILS) { await logout(); $('auth-status').textContent = 'Nhập sai PIN ' + PIN_MAX_FAILS + ' lần. Vui lòng đăng nhập Google lại.'; return; }
      $('auth-status').textContent = 'Sai mã PIN, còn ' + (PIN_MAX_FAILS - fails) + ' lần thử.';
      return;
    }
    localStorage.removeItem(PIN_FAIL_KEY);
    unlockApp();
  });
  $('btn-pin-reset').addEventListener('click', logout);
  $('btn-new-month').addEventListener('click', function () { if (data) newMonthForm(); });
  $('month-select').addEventListener('change', function () { send('state_get', { month: this.value }); });
  document.querySelectorAll('.nav button').forEach(function (b) { b.addEventListener('click', function () { go(b.dataset.tab); }); });

  function initGoogle(retries) {
    if (window.google && window.google.accounts) {
      window.google.accounts.id.initialize({ client_id: window.APP_CONFIG.GOOGLE_CLIENT_ID, callback: async function (r) {
        $('auth-status').textContent = 'Đang xác minh tài khoản...';
        var res = await Api.call('auth_login', { id_token: r.credential });
        if (!res.ok) return showLogin(res.error.message);
        Api.setToken(res.data.session_token); email = res.data.email;
        showPin(localStorage.getItem(PIN_KEY) ? 'unlock' : 'setup');
      } });
      window.google.accounts.id.renderButton($('google-btn'), { theme: 'outline', size: 'large', width: 280 });
    } else if (retries > 0) setTimeout(function () { initGoogle(retries - 1); }, 300);
  }
  window.addEventListener('load', async function () {
    initGoogle(20);
    if (!Api.getToken()) return showLogin();
    var res = await Api.call('auth_me', {});
    if (res.ok) { email = res.data.email; showPin(localStorage.getItem(PIN_KEY) ? 'unlock' : 'setup'); }
    else if (res.error.code === Api.NETWORK_ERROR) $('auth-status').textContent = res.error.message;
    else { Api.setToken(''); showLogin(res.error.message); }
  });
})();
