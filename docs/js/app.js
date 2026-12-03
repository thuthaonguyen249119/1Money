(function () {
  var F = window.Format, Api = window.ApiClient;
  var PIN_KEY = '1money_pin_hash', PIN_FAIL_KEY = '1money_pin_fails', PIN_MAX_FAILS = 5;
  var TYPES = { fixed: 'Cố định', variable: 'Không cố định', card: 'Thẻ tín dụng', adhoc: 'Phát sinh', invest: 'Đầu tư' };
  var moreSub = '', cardQuery = '', invQuery = '';
  var reveal = { spend: false, invest: false }; // số tiền mặc định bị che, mỗi lần mở khóa che lại
  var data = null, tab = 'expenses', email = '', pinMode = 'unlock', unlocked = false;
  // Đồng bộ: mọi yêu cầu xếp hàng lần lượt; tick hiện ngay trên máy rồi gửi gộp
  var queue = Promise.resolve(), pending = {}, inflight = {}, tickTimer, wanted = '', switchSeq = 0, stateCache = {};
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
  // ---------- Che / hiện số tiền ----------
  function money(group, n) { return reveal[group] ? F.vnd(n) : '****'; }
  function eyeBtn(group) {
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    function part(tag, attrs) {
      var n = document.createElementNS(NS, tag);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      svg.append(n);
    }
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    part('path', { d: 'M2 12s3.600-6.500 10-6.500S22 12 22 12s-3.600 6.500-10 6.500S2 12 2 12z' });
    part('circle', { cx: 12, cy: 12, r: 3 });
    if (!reveal[group]) part('path', { d: 'M4 20L20 4' }); // gạch chéo = đang che
    var b = btn(svg, function () {
      reveal[group] = !reveal[group];
      render();
      var again = document.querySelector('.eye');
      if (again) again.focus();
    }, 'eye');
    b.setAttribute('aria-label', reveal[group] ? 'Ẩn số tiền' : 'Hiện số tiền');
    b.setAttribute('aria-pressed', reveal[group]);
    return b;
  }
  function secretKpi(group, label, value) {
    return el('div', { className: 'kpi' + (value < 0 ? ' negative' : '') }, el('span', {}, label), el('b', {}, money(group, value)));
  }
  function editBtn(onclick) { var b = btn('✎', onclick, 'icon-btn editable'); b.setAttribute('aria-label', 'Sửa'); return b; }

  function currentMonth() { return data.months.filter(function (m) { return m.id === data.month_id; })[0]; }
  function isLocked(id) { return data.months.some(function (m) { return m.id === (id || data.month_id) && m.status === 'locked'; }); }
  function guard(fn) {
    return function () { if (isLocked()) return toast('Tháng ' + F.month(data.month_id) + ' đã khóa. Mở khóa ở Thêm > Nguồn tiền nếu cần sửa.', true); fn(); };
  }

  var toastTimer;
  function toast(msg, isError) {
    var t = $('toast');
    t.textContent = msg; t.className = 'toast' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 4500);
  }

  function enqueue(job) {
    var result = queue.then(job);
    queue = result.catch(function (err) { console.error(err); });
    return result;
  }
  function syncStatus(error) {
    var n = Object.keys(pending).length + Object.keys(inflight).length, box = $('sync');
    box.textContent = error || 'Đang lưu ' + n + ' thay đổi…';
    box.className = 'sync' + (error ? ' error' : '') + (n || error ? '' : ' hidden');
  }

  // Áp 1 tick lên dữ liệu đang hiển thị và tính lại số dư dây chuyền
  function applyTick(state, t) {
    if (!state || state.month_id !== t.month) return;
    var row = state.expenses.filter(function (e) { return e.id === t.id; })[0];
    if (!row || row.is_paid === t.is_paid) return;
    row.is_paid = t.is_paid;
    var delta = (t.is_paid ? 1 : -1) * (row.amount || 0);
    state.months.forEach(function (m) {
      if (m.id === t.month) { m.paid += delta; m.unpaid -= delta; m.current_balance -= delta; }
      else if (m.id > t.month) { m.prev_balance -= delta; m.total_income -= delta; m.current_balance -= delta; }
    });
  }
  function accept(state) {
    data = state; wanted = state.month_id;
    [inflight, pending].forEach(function (set) { Object.keys(set).forEach(function (k) { applyTick(data, set[k]); }); });
    stateCache[data.month_id] = data;
  }

  function tick(e, checked) {
    var t = { id: e.id, month: data.month_id, is_paid: checked, amount: e.amount, tries: 0 };
    pending[t.month + '|' + t.id] = t;
    stateCache = {};
    applyTick(data, t);
    render();
    syncStatus();
    clearTimeout(tickTimer);
    tickTimer = setTimeout(flushTicks, 400);
  }

  function flushTicks() {
    clearTimeout(tickTimer);
    var keys = Object.keys(pending);
    if (!keys.length) return;
    var batch = pending;
    pending = {};
    Object.assign(inflight, batch);
    var seq = switchSeq;
    enqueue(async function () {
      if (!data) return;
      var items = keys.map(function (k) { return batch[k]; });
      var res = await Api.call('paid_batch', { items: items, view_month: wanted });
      // Bỏ khỏi hàng đang gửi, trừ khi đã có tick mới hơn cho cùng dòng
      var current = keys.filter(function (k) { return inflight[k] === batch[k]; });
      current.forEach(function (k) { delete inflight[k]; });
      if (res.ok) {
        // Đã chuyển sang tháng khác trong lúc chờ thì không ghi đè màn hình
        if (seq === switchSeq) { accept(res.data); render(); }
        syncStatus();
        if (res.data.notice) toast(res.data.notice, true);
        return;
      }
      if (/^SESSION_|^UNAUTHORIZED/.test(res.error.code)) { Api.setToken(''); showLogin(res.error.message + ' Các tick chưa lưu cần làm lại.'); return; }
      var retry = res.error.code === Api.NETWORK_ERROR || res.error.code === 'BUSY';
      var gaveUp = false;
      current.forEach(function (k) {
        if (pending[k]) return;
        if (retry && batch[k].tries < 3) { batch[k].tries++; pending[k] = batch[k]; } else gaveUp = true;
      });
      if (Object.keys(pending).length) { syncStatus('Chưa lưu được, đang thử lại…'); tickTimer = setTimeout(flushTicks, 4000); }
      else syncStatus();
      if (gaveUp) {
        toast('Không lưu được tick: ' + res.error.message, true);
        var fresh = await Api.call('state_get', { month: wanted });
        if (fresh.ok) { accept(fresh.data); render(); }
      }
    });
  }

  // Gửi thao tác, nhận lại toàn bộ trạng thái đã tính từ server
  function send(action, payload, requestId) {
    flushTicks();
    var seq = switchSeq;
    if (action !== 'state_get') toast('Đang lưu...');
    return enqueue(async function () {
      var body = Object.assign({ view_month: wanted }, payload || {});
      var res = await Api.call(action, body, requestId);
      if (!res.ok) {
        var code = res.error.code;
        if (/^SESSION_|^UNAUTHORIZED/.test(code)) { Api.setToken(''); showLogin(res.error.message); return false; }
        if (code === 'CONFLICT' || code === 'NOT_FOUND') {
          var fresh = await Api.call('state_get', { month: wanted });
          if (fresh.ok) accept(fresh.data);
        }
        render(); toast(res.error.message, true);
        return false;
      }
      if (action !== 'state_get') stateCache = {};
      // Người dùng đã chuyển sang tháng khác thì bỏ kết quả cũ
      if (seq === switchSeq) accept(res.data);
      $('toast').classList.add('hidden');
      if (res.data.notice) toast(res.data.notice);
      else if (action !== 'state_get') toast('Đã lưu.');
      render();
      return true;
    });
  }

  // Đổi tháng: hiện ngay bản đã xem (nếu có) rồi làm mới từ server
  function switchMonth(id) {
    switchSeq++;
    wanted = id;
    if (stateCache[id]) { data = stateCache[id]; render(); }
    else toast('Đang tải tháng ' + F.month(id) + '...');
    send('state_get', { month: id });
  }

  function ask(message) { return window.confirm(message); }
  function plain(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase(); }
  // Ô tìm kiếm: chỉ vẽ lại danh sách để không mất con trỏ khi đang gõ
  function searchable(placeholder, value, onQuery, build) {
    var list = el('div', {});
    function draw(q) { list.textContent = ''; list.append.apply(list, [].concat(build(plain(q.trim())))); }
    var input = el('input', { type: 'search', className: 'search', placeholder: placeholder, value: value, 'aria-label': placeholder,
      oninput: function () { onQuery(input.value); draw(input.value); } });
    draw(value);
    return [input, list];
  }

  // ---------- Ô ngày tháng theo thứ tự Ngày / Tháng / Năm ----------
  function pad(n) { return String(n).padStart(2, '0'); }
  function dateInput(value, withDay) {
    var parts = String(value).split('-').map(Number);
    var y = parts[0], m = parts[1], d = parts[2] || 1;
    function select(label, from, to, chosen, text) {
      var n = el('select', { 'aria-label': label });
      for (var i = from; i <= to; i++) n.append(el('option', { value: i }, text(i)));
      n.value = chosen;
      return n;
    }
    var year = select('Năm', Math.min(y, 2020), Math.max(y, new Date().getFullYear() + 5), y, String);
    var month = select('Tháng', 1, 12, m, function (i) { return 'Th ' + pad(i); });
    var day = withDay ? select('Ngày', 1, 31, d, pad) : null;
    function fit() {
      var max = new Date(+year.value, +month.value, 0).getDate(), keep = Math.min(+day.value, max);
      day.textContent = '';
      for (var i = 1; i <= max; i++) day.append(el('option', { value: i }, pad(i)));
      day.value = keep;
    }
    if (day) { fit(); year.onchange = month.onchange = fit; }
    return {
      node: el('div', { className: 'date-grid' + (day ? '' : ' two') }, day, month, year),
      get: function () { return year.value + '-' + pad(month.value) + (day ? '-' + pad(day.value) : ''); }
    };
  }

  // ---------- Modal biểu mẫu ----------
  function closeModal() { $('modal').classList.add('hidden'); $('modal').textContent = ''; }
  // Dựng các ô nhập; trả về phần tử và hàm lấy giá trị
  function buildFields(fields) {
    var getters = {};
    var nodes = fields.map(function (f) {
      var input;
      if (f.type === 'date' || f.type === 'month') {
        var dt = dateInput(f.value || today(), f.type === 'date');
        getters[f.key] = dt.get;
        return el('div', { className: 'field' }, el('span', {}, f.label + (f.type === 'date' ? ' (ngày / tháng / năm)' : '')), dt.node);
      }
      if (f.type === 'select') {
        input = el('select', {}, f.options.map(function (o) { return el('option', { value: o[0] }, o[1]); }));
        input.value = f.value || f.options[0][0];
      } else if (f.type === 'checkbox') {
        input = el('input', { type: 'checkbox', checked: !!f.value });
        getters[f.key] = function () { return input.checked; };
        return el('label', { className: 'inline-check' }, input, f.label);
      } else if (f.type === 'money') {
        input = el('input', { type: 'text', inputMode: 'numeric', placeholder: 'Ví dụ: 1.000.000', value: F.dots(f.value) });
        input.addEventListener('input', function () { input.value = F.dots(input.value); });
      } else {
        input = el('input', { type: f.type || 'text', value: f.value || '' });
      }
      getters[f.key] = f.type === 'money' ? function () { return F.parse(input.value); } : function () { return input.value; };
      return el('label', { className: 'field' }, el('span', {}, f.label), input);
    });
    return { nodes: nodes, values: function () {
      var out = {};
      Object.keys(getters).forEach(function (k) { out[k] = getters[k](); });
      return out;
    } };
  }
  // Chặn bấm Lưu 2 lần; gửi lại đúng nội dung cũ thì giữ nguyên request_id
  function submitter(built, onSave) {
    var requestId = '', lastBody = '', saving = false;
    return async function (ev) {
      ev.preventDefault();
      if (saving) return;
      var v = built.values(), key = JSON.stringify(v);
      if (key !== lastBody) { lastBody = key; requestId = Api.newRequestId(); }
      saving = true;
      var done = await onSave(v, requestId);
      saving = false;
      if (done) closeModal();
    };
  }
  function openModal(node) {
    $('modal').textContent = '';
    $('modal').append(node);
    $('modal').classList.remove('hidden');
  }
  function form(title, fields, onSave, onDelete, deleteText, confirmText) {
    var built = buildFields(fields);
    openModal(el('form', { className: 'modal', onsubmit: submitter(built, onSave) }, el('h3', {}, title), built.nodes,
      el('div', { className: 'btn-row' }, btn('Hủy', closeModal), el('button', { type: 'submit', className: 'btn-primary' }, 'Lưu')),
      onDelete ? el('div', { className: 'btn-row', style: 'margin-top:10px' }, btn(deleteText || 'Xóa', async function () {
        if (ask(confirmText || (deleteText || 'Xóa') + '? Không hoàn tác được.') && await onDelete()) closeModal();
      }, 'btn-danger')) : null));
  }

  function today() {
    var d = new Date(), t = today_() + '-' + String(d.getDate()).padStart(2, '0');
    return !data.month_id || t.slice(0, 7) === data.month_id ? t : data.month_id + '-01';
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
      { key: 'month', label: 'Tháng / năm', type: 'month', value: nextMonthId() },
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
        tick(e, box.checked);
      } });
      var money = e.amount === null ? btn('Chưa nhập', guard(function () { expenseForm(e); }), 'missing') : F.vnd(e.amount);
      var action;
      if (e.linked) action = btn('›', function () { go(e.type === 'card' ? 'cards' : 'invest'); }, 'icon-btn');
      else if (e.type === 'invest') {
        action = btn('×', guard(function () {
          if (ask('Xóa khoản "' + e.name + '"? Số dư sẽ thay đổi.')) send('expense_delete', { id: e.id, version: e.version });
        }), 'icon-btn editable');
        action.setAttribute('aria-label', 'Xóa');
      } else action = editBtn(guard(function () { expenseForm(e); }));
      return row({ cls: e.is_paid ? 'paid' : '', lead: el('label', { className: 'check' }, box), name: e.name, meta: e.meta || TYPES[e.type], money: money, action: action });
    });
    var total = secretKpi('spend', 'Tổng nguồn tiền', m.total_income);
    total.append(el('small', {}, 'Dư tháng trước: ' + money('spend', m.prev_balance)), el('small', {}, 'Tiền mới: ' + money('spend', m.new_income)));
    return [
      card(null, el('div', { className: 'hero' + (m.current_balance < 0 ? ' negative' : '') }, el('div', {}, el('span', {}, 'Số dư hiện tại'), el('b', {}, money('spend', m.current_balance))), eyeBtn('spend')),
        el('div', { className: 'kpis' }, total, secretKpi('spend', 'Đã trả', m.paid)),
        m.missing_count ? el('p', { className: 'sub', style: 'margin-top:10px' }, m.missing_count + ' khoản chưa nhập số tiền nên chưa được tính.') : null),
      el('div', { className: 'btn-row' }, btn('+ Khoản chi', guard(function () { expenseForm(); }), 'btn-primary editable'),
        btn('Lấy khoản mẫu', guard(function () { send('expense_sync_templates', { month: data.month_id }); }), 'editable')),
      card('Khoản chi tháng ' + F.month(m.id), list.length ? el('div', { className: 'editable' }, list) : note('Chưa có khoản chi nào.'))
    ];
  }

  // ---------- Nguồn tiền ----------
  function monthForm(m) {
    form('Tháng ' + F.month(m.id), [
      { key: 'new_income', label: 'Nguồn tiền mới (₫)', type: 'money', value: m.new_income },
      { key: 'note', label: 'Ghi chú', value: m.note }
    ], function (v, rid) { return send('month_update', Object.assign(v, { id: m.id, version: m.version }), rid); });
  }
  function deleteMonth(m) {
    if (m.status === 'locked') return toast('Tháng đã khóa. Hãy mở khóa trước khi xóa.', true);
    if (ask('XÓA tháng ' + F.month(m.id) + '?\nSẽ xóa nguồn tiền, ' + m.expense_count + ' khoản chi và ' + m.card_tx_count +
      ' giao dịch thẻ của tháng. Tiền đầu tư được giữ lại.\nSố dư các tháng sau sẽ được tính lại. Không hoàn tác được.')) {
      send('month_delete', { id: m.id, version: m.version, confirm: m.id });
    }
  }
  function viewIncomes() {
    if (!data.months.length) return [card(null, note('Chưa có tháng nào. Bấm "+ Tháng" để tạo.'))];
    return [card(null, data.months.slice().reverse().map(function (m) {
      var locked = m.status === 'locked';
      return el('div', { className: 'row', style: 'flex-wrap:wrap' },
        el('div', { className: 'main' }, el('div', { className: 'name' }, el('b', {}, F.month(m.id)), locked ? ' · Đã khóa' : ' · Đang mở'),
          el('div', { className: 'meta' }, 'Dư tháng trước ' + F.vnd(m.prev_balance) + ' + mới ' + F.vnd(m.new_income)),
          m.note ? el('div', { className: 'meta' }, m.note) : null),
        el('div', { className: 'money' }, F.vnd(m.total_income)),
        el('div', { className: 'btn-row', style: 'width:100%' },
          btn('Sửa', function () { if (locked) return toast('Tháng đã khóa, không thể sửa.', true); monthForm(m); }),
          btn(locked ? 'Mở khóa' : 'Khóa sổ', function () {
            if (ask((locked ? 'Mở khóa' : 'Khóa sổ') + ' tháng ' + F.month(m.id) + '?')) send('month_set_status', { id: m.id, version: m.version, status: locked ? 'open' : 'locked' });
          }),
          btn('Xóa', function () { deleteMonth(m); }, 'btn-danger')));
    }))];
  }

  // ---------- Thẻ tín dụng ----------
  function cardForm(c) {
    var fields = [{ key: 'name', label: 'Tên thẻ (không nhập số thẻ)', value: c && c.name }, { key: 'note_limit', label: 'Hạn mức / ngày sao kê', value: c && c.note_limit }];
    if (c) fields.push({ key: 'is_active', label: 'Đang sử dụng', type: 'checkbox', value: c.is_active });
    form(c ? 'Sửa thẻ' : 'Thêm thẻ', fields, function (v, rid) {
      return c ? send('card_update', Object.assign(v, { id: c.id, version: c.version }), rid) : send('card_add', v, rid);
    }, c ? function () { return send('card_delete', { id: c.id, version: c.version, confirm: c.id }); } : null, 'Xóa thẻ',
      c && 'XÓA thẻ "' + c.name + '"?\nSẽ xóa luôn ' + c.tx_count + ' giao dịch của thẻ ở mọi tháng và tính lại số dư. Không hoàn tác được.');
  }
  function cardTxForm(t) {
    var options = data.cards.filter(function (c) { return c.is_active || (t && t.card_id === c.id); }).map(function (c) { return [c.id, c.name]; });
    if (!options.length) return toast('Hãy thêm thẻ trước.', true);
    form(t ? 'Sửa giao dịch thẻ' : 'Quẹt thẻ', [
      { key: 'date', label: 'Ngày giao dịch', type: 'date', value: t ? t.date : today() },
      { key: 'card_id', label: 'Thẻ', type: 'select', value: t && t.card_id, options: options },
      { key: 'description', label: 'Nội dung', value: t && t.description },
      { key: 'amount', label: 'Số tiền (₫)', type: 'money', value: t && t.amount }
    ], function (v, rid) {
      return t ? send('card_tx_update', Object.assign(v, { id: t.id, version: t.version }), rid) : send('card_tx_add', v, rid);
    }, t ? function () { return send('card_tx_delete', { id: t.id, version: t.version }); } : null);
  }
  // So tổng chi thẻ với tháng liền trước. Chi tăng = xấu (đỏ), giảm = tốt (xanh)
  function cardCompare(total) {
    var y = +data.month_id.slice(0, 4), mo = +data.month_id.slice(5);
    var prevId = (mo === 1 ? y - 1 : y) + '-' + pad(mo === 1 ? 12 : mo - 1);
    if (!data.months.some(function (x) { return x.id === prevId; })) return el('small', {}, 'Chưa có dữ liệu tháng ' + F.month(prevId) + ' để so sánh.');
    var before = data.summary.spend.filter(function (r) { return r.type === 'card' && r.month === prevId; })
      .reduce(function (s, r) { return s + r.amount; }, 0);
    var diff = total - before, was = 'tháng ' + F.month(prevId) + ' (' + F.vnd(before) + ')';
    if (!diff) return el('small', {}, '= Không đổi so với ' + was);
    return el('small', { className: 'trend ' + (diff > 0 ? 'bad' : 'good') },
      el('span', { className: 'arrow', 'aria-hidden': 'true' }, diff > 0 ? '↑' : '↓'),
      el('span', {}, (diff > 0 ? 'Tăng ' : 'Giảm ') + F.vnd(Math.abs(diff)) + (before ? ' (' + F.pct(diff / before) + ')' : '') + ' so với ' + was));
  }

  function viewCards() {
    var names = {};
    data.cards.forEach(function (c) { names[c.id] = c.name; });
    var total = data.cards.reduce(function (s, c) { return s + c.monthly_total; }, 0);
    var cardList = card('Danh sách thẻ', data.cards.length ? data.cards.map(function (c) {
      return row({ name: c.name + (c.is_active ? '' : ' (ngừng dùng)'), meta: c.note_limit, money: F.vnd(c.monthly_total), action: btn('✎', function () { cardForm(c); }, 'icon-btn') });
    }) : note('Chưa có thẻ nào.'));
    if (!data.month_id) return [el('div', { className: 'btn-row' }, btn('+ Thẻ mới', function () { cardForm(); }, 'btn-primary')), cardList];
    return [
      card(null, el('div', { className: 'kpi big' }, el('span', {}, 'Tổng chi tiêu thẻ tháng ' + F.month(data.month_id)), el('b', {}, F.vnd(total)), cardCompare(total))),
      el('div', { className: 'btn-row' }, btn('+ Giao dịch', guard(function () { cardTxForm(); }), 'btn-primary editable'), btn('+ Thẻ mới', function () { cardForm(); })),
      cardList,
      card('Nhật ký quẹt thẻ tháng ' + F.month(data.month_id), searchable('Tìm theo tên thẻ', cardQuery, function (q) { cardQuery = q; }, function (q) {
        var found = data.card_tx.filter(function (t) { return plain(names[t.card_id]).indexOf(q) !== -1; });
        if (!found.length) return note(q ? 'Không có giao dịch khớp.' : 'Tháng này chưa có giao dịch.');
        var sum = found.reduce(function (s, t) { return s + t.amount; }, 0);
        return [q ? note(found.length + ' giao dịch · ' + F.vnd(sum)) : '', el('div', { className: 'editable' }, found.map(function (t) {
          return row({ name: t.description || names[t.card_id], meta: F.date(t.date) + ' · ' + names[t.card_id], money: F.vnd(t.amount), action: editBtn(guard(function () { cardTxForm(t); })) });
        }))];
      }))
    ];
  }

  // ---------- Đầu tư: Danh mục > Tên đầu tư > Lần nạp ----------
  function allItems() {
    return data.investment.categories.reduce(function (out, c) {
      return out.concat(c.items.map(function (i) { return { item: i, cat: c }; }));
    }, []);
  }
  function categoryForm(c) {
    form(c ? 'Sửa danh mục' : 'Tạo danh mục', [{ key: 'name', label: 'Tên danh mục', value: c && c.name }], function (v, rid) {
      return c ? send('cat_update', Object.assign(v, { id: c.id, version: c.version }), rid) : send('cat_add', v, rid);
    }, c ? function () { return send('cat_delete', { id: c.id, version: c.version }); } : null, 'Xóa danh mục');
  }
  function catOptions() { return data.investment.categories.map(function (c) { return [c.id, c.name]; }); }
  function newItemForm(c) {
    form('Tạo tên đầu tư · ' + c.name, [
      { key: 'name', label: 'Tên con danh mục / tên tiền đầu tư', value: '' },
      { key: 'amount', label: 'Số tiền nạp (₫) — để trống nếu chưa nạp', type: 'money' },
      { key: 'date', label: 'Ngày nạp', type: 'date', value: today() }
    ], function (v, rid) { return send('item_add', Object.assign(v, { cat_id: c.id }), rid); });
  }
  function settle(i) {
    if (ask('TẤT TOÁN "' + i.name + '"?\nXóa sạch dữ liệu đầu tư của tên này (lũy kế ' + F.vnd(i.total) + ').\n' +
      'App KHÔNG tự cộng số tiền này vào Nguồn tiền; số dư giữ nguyên, Chi tiêu giữ dòng "Đã tất toán".\nKhông hoàn tác được.')) {
      send('item_settle', { id: i.id, version: i.version, confirm: i.id }).then(function (ok) { if (ok) closeModal(); });
    }
  }
  function removeItem(i) {
    if (ask('XÓA "' + i.name + '" (chỉ dùng khi nhập nhầm)?\nXóa cả ' + i.deposit_count + ' lần nạp và các khoản chi tương ứng, ' +
      'nên số dư những tháng đó sẽ TĂNG lại. Không hoàn tác được.')) {
      send('item_delete', { id: i.id, version: i.version, confirm: i.id }).then(function (ok) { if (ok) closeModal(); });
    }
  }
  // Pop-up thao tác của 1 tên đầu tư
  function itemMenu(i) {
    var panel = el('div', {});
    function open(fields, onSave) {
      var built = buildFields(fields);
      panel.textContent = '';
      panel.append(el('form', { onsubmit: submitter(built, onSave) }, built.nodes,
        el('div', { className: 'btn-row' }, el('button', { type: 'submit', className: 'btn-primary' }, 'Lưu'))));
    }
    var close = btn('×', closeModal, 'icon-btn');
    close.setAttribute('aria-label', 'Đóng');
    openModal(el('div', { className: 'modal' },
      el('div', { className: 'modal-head' }, el('h3', {}, i.name), close),
      note('Lũy kế ' + F.vnd(i.total) + ' · nạp tháng này ' + F.vnd(i.month_added)),
      el('div', { className: 'btn-row', style: 'margin:12px 0' },
        btn('Nạp tiền', function () {
          open([{ key: 'amount', label: 'Số tiền (₫)', type: 'money' }, { key: 'date', label: 'Ngày nạp', type: 'date', value: today() }, { key: 'description', label: 'Nội dung' }],
            function (v, rid) { return send('dep_add', Object.assign(v, { item_id: i.id }), rid); });
        }, 'btn-primary'),
        btn('Sửa tên', function () {
          open([{ key: 'name', label: 'Tên', value: i.name }, { key: 'cat_id', label: 'Danh mục', type: 'select', value: i.cat_id, options: catOptions() }],
            function (v, rid) { return send('item_update', Object.assign(v, { id: i.id, version: i.version }), rid); });
        })),
      el('div', { className: 'btn-row', style: 'margin-bottom:12px' }, btn('Tất toán', function () { settle(i); }, 'btn-danger'), btn('Xóa', function () { removeItem(i); }, 'btn-danger')),
      panel));
  }
  function depositForm(d, itemId) {
    var options = allItems().map(function (x) { return [x.item.id, x.cat.name + ' › ' + x.item.name]; });
    form(d ? 'Sửa lần nạp' : 'Nạp thêm tiền', [
      { key: 'item_id', label: 'Tên đầu tư', type: 'select', value: d ? d.item_id : itemId, options: options },
      { key: 'amount', label: 'Số tiền (₫)', type: 'money', value: d && d.amount },
      { key: 'date', label: 'Ngày nạp', type: 'date', value: d ? d.date : today() },
      { key: 'description', label: 'Nội dung', value: d && d.description }
    ], function (v, rid) {
      return d ? send('dep_update', Object.assign(v, { id: d.id, version: d.version }), rid) : send('dep_add', v, rid);
    }, d ? function () { return send('dep_delete', { id: d.id, version: d.version }); } : null, 'Xóa lần nạp');
  }
  function viewInvest() {
    var inv = data.investment, label = data.month_id ? F.month(data.month_id) : '';
    var names = {};
    allItems().forEach(function (x) { names[x.item.id] = { item: x.item.name, cat: x.cat.name }; });
    var head = [
      card(null, el('div', { className: 'card-head' }, el('h2', {}, 'Tổng quan đầu tư'), eyeBtn('invest')),
        el('div', { className: 'kpis' }, secretKpi('invest', 'Lũy kế đầu tư', inv.total), kpi('Nạp trong tháng ' + label, inv.month_added))),
      el('div', { className: 'btn-row' }, btn('Tạo danh mục', function () { categoryForm(); }, 'btn-primary'))
    ];
    var cats = inv.categories.map(function (c) {
      return card(null,
        row({ name: el('b', {}, c.name), meta: 'Lũy kế ' + F.vnd(c.total), action: editBtn(function () { categoryForm(c); }) }),
        c.items.map(function (i) {
          return btn([el('span', { className: 'main' }, i.name, el('span', { className: 'meta' }, 'Nạp tháng này: ' + F.vnd(i.month_added))),
            el('b', {}, F.vnd(i.total)), el('span', { className: 'chev' }, '›')], function () { itemMenu(i); }, 'tap');
        }),
        el('div', { className: 'btn-row', style: 'margin-top:8px' }, btn('+ Tạo tên con danh mục', function () { newItemForm(c); })));
    });
    return head.concat(cats.length ? cats : [card(null, note('Chưa có danh mục. Bấm "Tạo danh mục" để bắt đầu.'))],
      card('Nhật ký đầu tư' + (label ? ' tháng ' + label : ''), searchable('Tìm theo tên, danh mục, nội dung', invQuery, function (q) { invQuery = q; }, function (q) {
        var found = inv.deposits.filter(function (d) {
          return (!data.month_id || d.date.slice(0, 7) === data.month_id) &&
            plain(names[d.item_id].item + ' ' + names[d.item_id].cat + ' ' + d.description).indexOf(q) !== -1;
        });
        if (!found.length) return note(q ? 'Không có lần nạp khớp trong tháng này.' : 'Tháng này chưa có lần nạp.');
        var sum = found.reduce(function (s, d) { return s + d.amount; }, 0);
        return [note(found.length + ' lần nạp · ' + F.vnd(sum))].concat(found.map(function (d) {
          return row({ name: names[d.item_id].item, meta: F.date(d.date) + ' · ' + names[d.item_id].cat + (d.description ? ' · ' + d.description : ''), money: F.vnd(d.amount),
            action: btn('✎', function () {
              if (isLocked(d.date.slice(0, 7))) return toast('Tháng ' + F.month(d.date.slice(0, 7)) + ' đã khóa.', true);
              depositForm(d);
            }, 'icon-btn') });
        }));
      })));
  }

  // ---------- Summary (xem report.js) ----------
  function viewSummary() {
    if (!data.month_id) return [card(null, note('Chưa có tháng nào để lập báo cáo. Hãy bấm "+ Tháng" để tạo.'))];
    return [window.Report.render(data, render)];
  }

  // ---------- Thêm: Nguồn tiền / Khoản mẫu / Cài đặt ----------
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
  function viewTemplates() {
    return [card(null, note('Khoản được chọn sẽ tự xuất hiện khi tạo tháng mới.'),
      data.templates.map(function (t) {
        var box = el('input', { type: 'checkbox', checked: t.is_selected, 'aria-label': 'Chọn: ' + t.name, onchange: function () {
          send('template_update', Object.assign({}, t, { is_selected: box.checked }));
        } });
        return row({ lead: el('label', { className: 'check' }, box), name: t.name, meta: t.is_fixed ? 'Cố định' : 'Không cố định', money: t.is_fixed ? F.vnd(t.template_amount) : '—', action: btn('✎', function () { templateForm(t); }, 'icon-btn') });
      }),
      el('div', { className: 'btn-row', style: 'margin-top:10px' }, btn('+ Khoản mẫu', function () { templateForm(); }, 'btn-primary')))];
  }
  function viewSettings() {
    return [card(null, note('Tài khoản: ' + email),
      el('div', { className: 'stack', style: 'margin-top:12px' },
        btn('Sao lưu dữ liệu lên Drive', async function (ev) {
          var b = ev.currentTarget; b.disabled = true; toast('Đang sao lưu...');
          var res = await Api.call('backup_create', {});
          b.disabled = false;
          toast(res.ok ? 'Đã lưu "' + res.data.file_name + '" vào thư mục ' + res.data.folder_name + '.' : 'Lỗi sao lưu: ' + res.error.message, !res.ok);
        }),
        btn('Đổi mã PIN', function () { showPin('setup'); }),
        btn('Đăng xuất', logout, 'btn-danger')))];
  }
  var MORE = { summary: ['Summary', viewSummary], incomes: ['Nguồn tiền', viewIncomes], templates: ['Khoản mẫu', viewTemplates], settings: ['Cài đặt', viewSettings] };
  function viewMore() {
    if (!moreSub) {
      return Object.keys(MORE).map(function (k) {
        return btn([el('span', {}, MORE[k][0]), el('span', {}, '›')], function () { moreSub = k; render(); window.scrollTo(0, 0); }, 'glass menu-item');
      });
    }
    return [el('div', { className: 'subhead' }, btn('‹ Quay lại', function () { moreSub = ''; render(); }), el('h2', {}, MORE[moreSub][0]))].concat(MORE[moreSub][1]());
  }

  var VIEWS = { expenses: viewExpenses, cards: viewCards, invest: viewInvest, more: viewMore };
  function onSummary() { return tab === 'more' && moreSub === 'summary'; }
  function render() {
    if (!data || !unlocked) return;
    var select = $('month-select');
    select.textContent = '';
    data.months.slice().reverse().forEach(function (m) { select.append(el('option', { value: m.id }, F.month(m.id) + (m.status === 'locked' ? ' (khóa)' : ''))); });
    select.value = data.month_id;
    select.classList.toggle('hidden', !data.months.length);
    document.querySelectorAll('.nav button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === tab); });
    $('app-screen').classList.toggle('wide', onSummary());
    var view = $('view');
    var focused = view.contains(document.activeElement) && document.activeElement.type === 'search' ? document.activeElement.getAttribute('aria-label') : '';
    view.textContent = '';
    var lockedView = isLocked() && ['expenses', 'cards'].indexOf(tab) !== -1;
    view.className = 'stack' + (lockedView ? ' locked' : '');
    if (!data.month_id && tab === 'expenses') {
      view.append(card('Bắt đầu', note('Chưa có tháng nào. Bạn có thể khai báo khoản mẫu ở Thêm > Khoản mẫu trước, rồi tạo tháng đầu tiên.'),
        el('div', { className: 'btn-row', style: 'margin-top:12px' }, btn('+ Tạo tháng', newMonthForm, 'btn-primary'))));
      return;
    }
    if (lockedView) view.append(el('div', { className: 'banner' }, 'Tháng ' + F.month(data.month_id) + ' đã khóa — chỉ xem.'));
    view.append.apply(view, VIEWS[tab]().filter(Boolean));
    var again = focused && view.querySelector('input[aria-label="' + focused + '"]');
    if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
  }
  function go(name) { tab = name; render(); window.scrollTo(0, 0); }

  // ---------- Đăng nhập & PIN ----------
  function screen(auth) { $('auth-screen').classList.toggle('hidden', !auth); $('app-screen').classList.toggle('hidden', auth); }
  function showLogin(msg) {
    reveal = { spend: false, invest: false };
    unlocked = false; data = null; pending = {}; inflight = {}; stateCache = {}; wanted = ''; clearTimeout(tickTimer); syncStatus(); closeModal(); screen(true);
    $('pin-box').classList.add('hidden'); $('google-btn').classList.remove('hidden');
    $('auth-status').textContent = msg || 'Vui lòng đăng nhập Google.';
  }
  function showPin(mode) {
    pinMode = mode; unlocked = false; reveal = { spend: false, invest: false }; screen(true);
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
    if (!data) wanted = '';
    if (!await send('state_get', { month: wanted || today_() }) && unlocked) {
      $('view').textContent = '';
      $('view').append(card('Không tải được dữ liệu', el('div', { className: 'btn-row' }, btn('Thử lại', unlockApp, 'btn-primary'), btn('Đăng xuất', logout))));
    }
  }
  async function logout() {
    flushTicks();
    await queue;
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
  $('month-select').addEventListener('change', function () { switchMonth(this.value); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) flushTicks(); });
  // Xoay ngang / phóng cửa sổ thì vẽ lại báo cáo cho đúng khổ
  window.matchMedia('(min-width: 760px)').addEventListener('change', function () { if (unlocked && data && onSummary()) render(); });
  window.addEventListener('beforeunload', function (ev) {
    if (Object.keys(pending).length || Object.keys(inflight).length) { flushTicks(); ev.preventDefault(); ev.returnValue = ''; }
  });
  document.querySelectorAll('.nav button').forEach(function (b) { b.addEventListener('click', function () { if (b.dataset.tab === 'more') moreSub = ''; go(b.dataset.tab); }); });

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
