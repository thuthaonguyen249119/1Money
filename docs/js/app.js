(function () {
  var PIN_KEY = '1money_pin_hash';
  var state = {
    email: '',
    months: [],
    currentMonthId: '',
    monthData: null,
    templates: [],
    activeTab: 'expenses',
    pinMode: 'unlock',
    lastFailedFn: null
  };

  var authScreen = document.getElementById('auth-screen');
  var appScreen = document.getElementById('app-screen');
  var bottomNav = document.getElementById('bottom-nav');
  var authStatus = document.getElementById('auth-status');
  var loginBox = document.getElementById('login-box');
  var pinBox = document.getElementById('pin-box');
  var pinPrompt = document.getElementById('pin-prompt');
  var pinInput = document.getElementById('pin-input');

  function setSaveStatus(type, text, retryFn) {
    var bar = document.getElementById('save-bar');
    var txt = document.getElementById('save-text');
    var retryBtn = document.getElementById('btn-retry');
    if (!type) {
      bar.classList.add('hidden');
      return;
    }
    bar.className = 'save-bar is-' + type;
    bar.classList.remove('hidden');
    txt.textContent = text;
    state.lastFailedFn = retryFn || null;
    retryBtn.classList.toggle('hidden', !retryFn);
  }

  document.getElementById('btn-retry').addEventListener('click', function () {
    if (state.lastFailedFn) state.lastFailedFn();
  });

  // Mỗi form giữ 1 tracker: gửi lại đúng nội dung cũ (bấm Lưu lại sau lỗi mạng) thì dùng lại request_id
  // để server bỏ qua bản trùng; nội dung đổi thì tạo request_id mới để không nhận nhầm kết quả cũ.
  function makeRequestTracker() {
    var lastKey = null;
    var lastId = null;
    return function (action, data) {
      var key = action + '|' + JSON.stringify(data);
      if (key !== lastKey) {
        lastKey = key;
        lastId = window.ApiClient.newRequestId();
      }
      return lastId;
    };
  }

  // Gọi API có khóa nút + chống gửi trùng. Trả về response (không throw).
  async function lockedCall(btn, tracker, action, data, loadingText) {
    var res = null;
    await runWithLock(btn, loadingText || 'Đang lưu...', async function () {
      res = await window.ApiClient.call(action, data, tracker(action, data));
    });
    return res;
  }

  function createMoneyInput(initialAmount) {
    var inp = document.createElement('input');
    inp.type = 'text';
    inp.inputMode = 'numeric';
    inp.placeholder = 'Ví dụ: 1.000.000';
    inp.value = (initialAmount === null || initialAmount === undefined) ? '' : window.Format.dots(initialAmount);
    inp.addEventListener('input', function () {
      inp.value = window.Format.dots(inp.value);
    });
    return inp;
  }

  var PIN_FAIL_KEY = '1money_pin_fails';
  var PIN_MAX_FAILS = 5;

  // Trả về null nếu trình duyệt không hỗ trợ băm an toàn (không dùng btoa vì gần như lưu PIN dạng rõ)
  async function sha256(text) {
    if (!(window.crypto && window.crypto.subtle)) return null;
    var buf = new TextEncoder().encode(text);
    var hash = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash)).map(function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
  }

  function getPinFails() {
    return Number(localStorage.getItem(PIN_FAIL_KEY) || 0);
  }

  function showAuthLogin(msg) {
    authScreen.classList.remove('hidden');
    appScreen.classList.add('hidden');
    bottomNav.classList.add('hidden');
    loginBox.classList.remove('hidden');
    pinBox.classList.add('hidden');
    authStatus.textContent = msg || 'Vui lòng đăng nhập Google.';
  }

  function showPinScreen(mode) {
    state.pinMode = mode;
    authScreen.classList.remove('hidden');
    appScreen.classList.add('hidden');
    bottomNav.classList.add('hidden');
    loginBox.classList.add('hidden');
    pinBox.classList.remove('hidden');
    pinInput.value = '';
    authStatus.textContent = 'Tài khoản: ' + state.email;
    pinPrompt.textContent = mode === 'setup'
      ? 'Đặt mã PIN 6 chữ số để khóa nhanh app trên máy này.'
      : 'Nhập mã PIN 6 chữ số để mở khóa.';
    pinInput.focus();
  }

  async function unlockApp() {
    authScreen.classList.add('hidden');
    appScreen.classList.remove('hidden');
    bottomNav.classList.remove('hidden');
    document.getElementById('settings-email').textContent = state.email;
    await loadInitialData();
  }

  document.getElementById('btn-pin-submit').addEventListener('click', async function () {
    var val = pinInput.value.trim();
    if (!/^\d{6}$/.test(val)) {
      authStatus.textContent = 'Mã PIN phải gồm đúng 6 chữ số.';
      return;
    }
    var h = await sha256(val);
    if (!h) {
      authStatus.textContent = 'Trình duyệt không hỗ trợ mã hóa an toàn cho PIN. Hãy mở app qua HTTPS hoặc dùng trình duyệt khác.';
      return;
    }
    if (state.pinMode === 'setup') {
      localStorage.setItem(PIN_KEY, h);
      localStorage.removeItem(PIN_FAIL_KEY);
      await unlockApp();
    } else {
      if (h === localStorage.getItem(PIN_KEY)) {
        localStorage.removeItem(PIN_FAIL_KEY);
        await unlockApp();
      } else {
        var fails = getPinFails() + 1;
        localStorage.setItem(PIN_FAIL_KEY, String(fails));
        pinInput.value = '';
        if (fails >= PIN_MAX_FAILS) {
          localStorage.removeItem(PIN_FAIL_KEY);
          await logoutAll();
          authStatus.textContent = 'Nhập sai PIN ' + PIN_MAX_FAILS + ' lần. Đã đăng xuất, vui lòng đăng nhập Google lại.';
          return;
        }
        authStatus.textContent = 'Sai mã PIN, còn ' + (PIN_MAX_FAILS - fails) + ' lần thử.';
      }
    }
  });

  document.getElementById('btn-pin-reset').addEventListener('click', logoutAll);
  document.getElementById('btn-logout').addEventListener('click', logoutAll);

  async function logoutAll() {
    try { await window.ApiClient.call('auth_logout', {}); } catch (e) {}
    window.ApiClient.setToken('');
    localStorage.removeItem(PIN_KEY);
    showAuthLogin('Đã đăng xuất.');
  }

  document.getElementById('btn-change-pin').addEventListener('click', function () {
    showPinScreen('setup');
  });

  async function checkSession() {
    if (!window.ApiClient.getToken()) {
      showAuthLogin('Vui lòng đăng nhập Google.');
      return;
    }
    var res = await window.ApiClient.call('auth_me', {});
    if (res.ok) {
      state.email = res.data.email;
      showPinScreen(localStorage.getItem(PIN_KEY) ? 'unlock' : 'setup');
    } else if (res.error.code === window.ApiClient.NETWORK_ERROR) {
      // Lỗi mạng: giữ nguyên phiên, chỉ báo lỗi
      authStatus.textContent = 'Không kết nối được server. Kiểm tra mạng rồi tải lại trang.';
    } else {
      window.ApiClient.setToken('');
      showAuthLogin(res.error.message || 'Phiên hết hạn.');
    }
  }

  async function handleGoogleCredential(response) {
    authStatus.textContent = 'Đang xác minh tài khoản...';
    try {
      var res = await window.ApiClient.call('auth_login', { id_token: response.credential });
      if (res.ok) {
        window.ApiClient.setToken(res.data.session_token);
        state.email = res.data.email;
        showPinScreen(localStorage.getItem(PIN_KEY) ? 'unlock' : 'setup');
      } else {
        showAuthLogin(res.error ? res.error.message : 'Từ chối đăng nhập.');
      }
    } catch (err) {
      showAuthLogin('Lỗi đăng nhập: ' + err.message);
    }
  }

  async function loadInitialData() {
    setSaveStatus('saving', 'Đang tải dữ liệu...');
    try {
      var mRes = await window.ApiClient.call('month_list', {});
      if (!mRes.ok) throw new Error(mRes.error.message);
      state.months = mRes.data.months;
      renderMonthSelect();

      if (state.months.length > 0) {
        state.currentMonthId = state.months[0].id;
        document.getElementById('month-select').value = state.currentMonthId;
        await loadMonth(state.currentMonthId);
      } else {
        state.monthData = null;
        renderMonthView();
        renderIncomesView();
      }
      setSaveStatus(null);
    } catch (err) {
      setSaveStatus('error', 'Không tải được dữ liệu: ' + err.message, loadInitialData);
    }
  }

  async function loadMonth(monthId) {
    setSaveStatus('saving', 'Đang tải ' + window.Format.monthLabel(monthId) + '...');
    try {
      var res = await window.ApiClient.call('month_get', { month_id: monthId });
      if (!res.ok) throw new Error(res.error.message);
      state.monthData = res.data;
      state.currentMonthId = monthId;
      renderMonthView();
      renderIncomesView();
      setSaveStatus(null);
    } catch (err) {
      setSaveStatus('error', err.message, function () { loadMonth(monthId); });
    }
  }

  function renderMonthSelect() {
    var sel = document.getElementById('month-select');
    sel.textContent = '';
    state.months.forEach(function (m) {
      var opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = window.Format.monthLabel(m.year_month);
      sel.appendChild(opt);
    });
    renderMonthManageList();
  }

  function renderMonthManageList() {
    var listEl = document.getElementById('month-manage-list');
    listEl.textContent = '';
    if (state.months.length === 0) {
      var empty = document.createElement('div'); empty.className = 'expense-row';
      empty.textContent = 'Chưa có tháng nào.';
      listEl.appendChild(empty);
      return;
    }
    var latest = latestYearMonth();
    state.months.forEach(function (m) {
      var row = document.createElement('div'); row.className = 'expense-row';
      var main = document.createElement('div'); main.className = 'row-main';
      var n = document.createElement('div'); n.className = 'row-name'; n.textContent = window.Format.monthLabel(m.year_month);
      var sub = document.createElement('div'); sub.className = 'row-sub';
      sub.textContent = m.year_month === latest ? 'Tháng hiện tại (đang mở)' : '🔒 Đã khóa';
      main.appendChild(n); main.appendChild(sub);
      var delBtn = document.createElement('button');
      delBtn.type = 'button'; delBtn.className = 'btn-danger btn-sm'; delBtn.textContent = 'Xóa';
      delBtn.addEventListener('click', function () { deleteMonth(m, delBtn); });
      row.appendChild(main); row.appendChild(delBtn);
      listEl.appendChild(row);
    });
  }

  async function deleteMonth(m, btn) {
    var label = window.Format.monthLabel(m.year_month);
    var code = m.year_month.slice(5, 7) + '/' + m.year_month.slice(0, 4);
    var extra = m.year_month === latestYearMonth()
      ? '\nĐây là tháng mới nhất: sau khi xóa, tháng trước đó sẽ mở khóa và sửa được lại.'
      : '';
    var typed = prompt('Xóa hẳn ' + label + ' cùng toàn bộ khoản chi, nguồn tiền và dữ liệu thẻ của tháng này. Không khôi phục được.' +
      extra + '\n\nGõ "' + code + '" để xác nhận:');
    if (typed === null) return;
    if (typed.trim() !== code) { alert('Nội dung xác nhận không khớp, chưa xóa gì.'); return; }
    setSaveStatus('saving', 'Đang xóa ' + label + '...');
    var res = await lockedCall(btn, makeRequestTracker(), 'month_delete', { month_id: m.id, confirm: m.id }, '...');
    if (!res) return;
    if (!res.ok) { setSaveStatus('error', res.error.message); return; }
    state.months = res.data.months;
    renderMonthSelect();
    if (state.currentMonthId === m.id || !state.months.some(function (x) { return x.id === state.currentMonthId; })) {
      state.currentMonthId = state.months.length ? state.months[0].id : '';
      if (state.currentMonthId) {
        document.getElementById('month-select').value = state.currentMonthId;
        await loadMonth(state.currentMonthId);
      } else {
        state.monthData = null;
        renderMonthView();
        renderIncomesView();
      }
    } else {
      document.getElementById('month-select').value = state.currentMonthId;
      // Xóa tháng mới nhất có thể mở khóa tháng đang xem -> tải lại
      await loadMonth(state.currentMonthId);
    }
    setSaveStatus('saved', 'Đã xóa ' + label);
  }

  document.getElementById('month-select').addEventListener('change', async function (e) {
    if (!e.target.value) return;
    await loadMonth(e.target.value);
    // Đang ở tab Thẻ: tải lại kỳ thẻ theo tháng mới để không hiển thị/sửa nhầm tháng cũ
    if (state.activeTab === 'cards' && state.selectedCardId) loadCardPeriod(state.selectedCardId);
  });

  // Tháng cũ (đã có tháng mới hơn) chỉ được xem, không sửa
  function isCurrentMonthLocked() {
    return Boolean(state.monthData && state.monthData.month && state.monthData.month.is_locked);
  }

  function renderMonthView() {
    var noMonthBox = document.getElementById('no-month-box');
    var content = document.getElementById('month-content');
    if (!state.monthData) {
      noMonthBox.classList.remove('hidden');
      content.classList.add('hidden');
      return;
    }
    noMonthBox.classList.add('hidden');
    content.classList.remove('hidden');

    var s = state.monthData.summary;
    var balEl = document.getElementById('balance-val');
    balEl.textContent = window.Format.vnd(s.current_balance);
    balEl.classList.toggle('is-negative', s.is_negative_balance);

    document.getElementById('paid-val').textContent = window.Format.vnd(s.paid_total);
    document.getElementById('unpaid-val').textContent = window.Format.vnd(s.unpaid_total);

    var projEl = document.getElementById('projected-val');
    projEl.textContent = window.Format.vnd(s.projected_remaining);
    projEl.className = 'metric-val ' + (s.projected_remaining === null ? '' : (s.is_negative_projected ? 'negative' : 'success'));

    var alertsEl = document.getElementById('alerts-box');
    alertsEl.textContent = '';
    var locked = isCurrentMonthLocked();
    if (locked) addAlert(alertsEl, 'warn', '🔒 Tháng cũ — chỉ xem. Số dư đã được chốt và chuyển sang tháng sau.');
    if (s.no_income_warning) addAlert(alertsEl, 'warn', 'ℹ️ Chưa nhập nguồn tiền của tháng này.');
    if (s.is_negative_balance) addAlert(alertsEl, 'danger', '⚠️ Số dư hiện tại đang âm ' + window.Format.vnd(s.current_balance));
    if (s.paid_missing_amount_count > 0) addAlert(alertsEl, 'warn', '⚠️ Có ' + s.paid_missing_amount_count + ' khoản đã tick nhưng thiếu số tiền.');
    if (s.missing_amount_count > 0) addAlert(alertsEl, 'warn', 'ℹ️ Còn thiếu ' + s.missing_amount_count + ' khoản chưa nhập số tiền.');

    var items = state.monthData.items;
    var doneCount = items.filter(function (x) { return x.is_paid; }).length;
    document.getElementById('list-count').textContent = doneCount + '/' + items.length + ' đã trả';

    var listEl = document.getElementById('expense-list');
    listEl.textContent = '';
    items.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'expense-row' + (item.is_paid ? ' is-paid' : '');

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tick-btn';
      btn.setAttribute('aria-pressed', item.is_paid ? 'true' : 'false');
      btn.textContent = item.is_paid ? '✓' : '';
      if (locked) btn.disabled = true;
      else btn.addEventListener('click', function () { togglePaid(item); });

      var clickArea = document.createElement('div');
      clickArea.className = 'row-click-area';
      if (!locked) clickArea.addEventListener('click', function () { openEditItemModal(item); });

      var main = document.createElement('div');
      main.className = 'row-main';
      var nameEl = document.createElement('div');
      nameEl.className = 'row-name';
      nameEl.textContent = item.name;
      main.appendChild(nameEl);

      if (item.is_paid && item.amount === null) {
        var w = document.createElement('div');
        w.className = 'row-sub warn-text';
        w.textContent = 'Đã tick, thiếu số tiền';
        main.appendChild(w);
      } else if (item.note) {
        var n = document.createElement('div');
        n.className = 'row-sub';
        n.textContent = item.note;
        main.appendChild(n);
      }

      var amtEl = document.createElement('div');
      amtEl.className = 'row-amount' + (item.amount === null ? ' is-empty' : '');
      amtEl.textContent = window.Format.vnd(item.amount);

      clickArea.appendChild(main);
      clickArea.appendChild(amtEl);
      row.appendChild(btn);
      row.appendChild(clickArea);
      listEl.appendChild(row);
    });
  }

  function addAlert(box, type, text) {
    var d = document.createElement('div');
    d.className = 'alert-pill ' + type;
    d.textContent = text;
    box.appendChild(d);
  }

  var pendingToggles = {};

  // retry: { nextPaid, reqId } của lần gửi trước, để "Thử lại" gửi đúng yêu cầu cũ (server bỏ qua nếu đã xử lý)
  async function togglePaid(item, retry) {
    if (pendingToggles[item.id]) return;
    var nextPaid = retry ? retry.nextPaid : !item.is_paid;
    var reqId = retry ? retry.reqId : window.ApiClient.newRequestId();
    pendingToggles[item.id] = true;
    setSaveStatus('saving', 'Đang lưu...');
    var res = await window.ApiClient.call('item_toggle_paid', {
      id: item.id,
      is_paid: nextPaid,
      version: item.version
    }, reqId);
    delete pendingToggles[item.id];
    if (res.ok) {
      state.monthData = res.data;
      renderMonthView();
      setSaveStatus('saved', 'Đã lưu');
    } else {
      renderMonthView();
      setSaveStatus('error', 'Lỗi lưu tick: ' + res.error.message, function () {
        togglePaid(item, { nextPaid: nextPaid, reqId: reqId });
      });
    }
  }

  var modalBackdrop = document.getElementById('modal-backdrop');
  var modalTitle = document.getElementById('modal-title');
  var modalBody = document.getElementById('modal-body');
  var modalActions = document.getElementById('modal-actions');

  function closeModal() {
    modalBackdrop.classList.add('hidden');
    modalBody.textContent = '';
    modalActions.textContent = '';
  }

  function openEditItemModal(item) {
    modalTitle.textContent = item.name;
    modalBody.textContent = '';
    modalActions.textContent = '';

    var amtInput = createMoneyInput(item.amount);
    // Khoản đã liên kết thẻ: số tiền do kỳ thẻ quyết định, không cho sửa trực tiếp ở đây
    var isCardLinked = Boolean(item.card_id);
    if (isCardLinked) amtInput.disabled = true;

    if (!isCardLinked && item.prev_amount !== null && item.prev_amount !== undefined) {
      var sug = document.createElement('div');
      sug.className = 'suggest-box';
      var sugTxt = document.createElement('span');
      sugTxt.textContent = 'Tháng trước: ' + window.Format.vnd(item.prev_amount);
      var sugBtn = document.createElement('button');
      sugBtn.type = 'button';
      sugBtn.className = 'btn-secondary btn-sm';
      sugBtn.textContent = 'Dùng số này';
      sugBtn.addEventListener('click', function () {
        amtInput.value = window.Format.dots(item.prev_amount);
      });
      sug.appendChild(sugTxt);
      sug.appendChild(sugBtn);
      modalBody.appendChild(sug);
    }

    var f1 = document.createElement('div');
    f1.className = 'field';
    var l1 = document.createElement('label');
    l1.textContent = 'Số tiền VND (để trống = Chưa nhập, 0 = 0 đ)';
    f1.appendChild(l1);
    f1.appendChild(amtInput);
    if (isCardLinked) {
      var cardHint = document.createElement('p');
      cardHint.className = 'sub-text';
      cardHint.textContent = 'Khoản này đã liên kết thẻ tín dụng. Số tiền được lấy từ mục 💳 Thẻ tín dụng, hãy sửa ở đó.';
      f1.appendChild(cardHint);
    }

    var f2 = document.createElement('div');
    f2.className = 'field';
    var l2 = document.createElement('label');
    l2.textContent = 'Ghi chú';
    var noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.value = item.note || '';
    f2.appendChild(l2);
    f2.appendChild(noteInput);

    var errLine = document.createElement('p');
    errLine.className = 'sub-text';
    errLine.style.color = 'var(--status-error)';
    modalBody.appendChild(f1);
    modalBody.appendChild(f2);
    modalBody.appendChild(errLine);

    var btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn-secondary';
    btnCancel.textContent = 'Đóng';
    btnCancel.addEventListener('click', closeModal);

    var btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.className = 'btn-primary';
    btnSave.textContent = 'Lưu';
    var tracker = makeRequestTracker();
    btnSave.addEventListener('click', async function () {
      errLine.textContent = '';
      var payload = { id: item.id, note: noteInput.value, version: item.version };
      // Không gửi amount cho khoản liên kết thẻ để server giữ nguyên số tiền từ kỳ thẻ
      if (!isCardLinked) payload.amount = window.Format.parseVndInput(amtInput.value);
      setSaveStatus('saving', 'Đang lưu...');
      var res = await lockedCall(btnSave, tracker, 'item_update', payload);
      if (!res) return;
      if (res.ok) {
        state.monthData = res.data;
        renderMonthView();
        setSaveStatus('saved', 'Đã lưu');
        closeModal();
      } else {
        errLine.textContent = 'Lỗi: ' + res.error.message + ' (Số bạn nhập vẫn được giữ, bấm Lưu để thử lại)';
        setSaveStatus('error', res.error.message);
      }
    });

    modalActions.appendChild(btnCancel);
    modalActions.appendChild(btnSave);
    modalBackdrop.classList.remove('hidden');
  }

  function latestYearMonth() {
    var latest = '';
    state.months.forEach(function (m) { if (m.year_month > latest) latest = m.year_month; });
    return latest;
  }

  function openNewMonthModal() {
    modalTitle.textContent = 'Tạo tháng mới';
    modalBody.textContent = '';
    modalActions.textContent = '';

    // Mặc định: tháng ngay sau tháng mới nhất; chưa có tháng nào thì lấy tháng hiện tại
    var latest = latestYearMonth();
    var defY, defM;
    if (latest) {
      defY = Number(latest.slice(0, 4)); defM = Number(latest.slice(5, 7)) + 1;
      if (defM > 12) { defM = 1; defY++; }
    } else {
      var now = new Date(); defY = now.getFullYear(); defM = now.getMonth() + 1;
    }
    var row = document.createElement('div');
    row.style.display = 'grid';
    row.style.gridTemplateColumns = '1fr 1fr';
    row.style.gap = '10px';

    var fM = document.createElement('div'); fM.className = 'field';
    var lM = document.createElement('label'); lM.textContent = 'Tháng';
    var selM = document.createElement('select'); selM.className = 'month-select';
    for (var m = 1; m <= 12; m++) {
      var opt = document.createElement('option');
      opt.value = String(m).padStart(2, '0');
      opt.textContent = 'Tháng ' + opt.value;
      if (m === defM) opt.selected = true;
      selM.appendChild(opt);
    }
    fM.appendChild(lM); fM.appendChild(selM);

    var fY = document.createElement('div'); fY.className = 'field';
    var lY = document.createElement('label'); lY.textContent = 'Năm';
    var inpY = document.createElement('input'); inpY.type = 'number'; inpY.inputMode = 'numeric';
    inpY.value = String(defY);
    fY.appendChild(lY); fY.appendChild(inpY);

    row.appendChild(fM); row.appendChild(fY);
    var errLine = document.createElement('p'); errLine.style.color = 'var(--status-error)';
    modalBody.appendChild(row);
    if (latest) {
      var info = document.createElement('p');
      info.className = 'sub-text';
      info.textContent = 'Khi tạo tháng mới, ' + window.Format.monthLabel(latest) +
        ' sẽ bị khóa (chỉ xem) và số dư (Tổng nguồn tiền − Đã trả) được chuyển sang thành nguồn tiền "Số dư tháng trước".';
      modalBody.appendChild(info);
    }
    modalBody.appendChild(errLine);

    var btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn-secondary';
    btnCancel.textContent = 'Hủy';
    btnCancel.addEventListener('click', closeModal);

    var btnOk = document.createElement('button');
    btnOk.type = 'button';
    btnOk.className = 'btn-primary';
    btnOk.textContent = 'Tạo tháng';
    var tracker = makeRequestTracker();
    btnOk.addEventListener('click', async function () {
      errLine.textContent = '';
      var year = inpY.value.trim();
      if (!/^\d{4}$/.test(year) || Number(year) < 2000 || Number(year) > 2100) {
        errLine.textContent = 'Năm không hợp lệ (2000–2100).';
        return;
      }
      var ym = year + '-' + selM.value;
      if (state.months.some(function (m) { return m.year_month === ym; })) {
        errLine.textContent = window.Format.monthLabel(ym) + ' đã tồn tại.';
        return;
      }
      if (latest && ym < latest) {
        errLine.textContent = 'Chỉ tạo được tháng sau ' + window.Format.monthLabel(latest) + '.';
        return;
      }
      setSaveStatus('saving', 'Đang tạo tháng...');
      var res = await lockedCall(btnOk, tracker, 'month_create', { year_month: ym }, 'Đang tạo...');
      if (!res) return;
      if (!res.ok) {
        errLine.textContent = res.error.message;
        setSaveStatus('error', res.error.message);
        return;
      }
      state.monthData = res.data;
      state.currentMonthId = res.data.month.id;
      var mRes = await window.ApiClient.call('month_list', {});
      if (mRes.ok) { state.months = mRes.data.months; renderMonthSelect(); }
      document.getElementById('month-select').value = state.currentMonthId;
      renderMonthView();
      renderIncomesView();
      setSaveStatus('saved', 'Đã tạo ' + window.Format.monthLabel(state.currentMonthId));
      closeModal();
    });
    modalActions.appendChild(btnCancel);
    modalActions.appendChild(btnOk);
    modalBackdrop.classList.remove('hidden');
  }

  document.getElementById('btn-new-month').addEventListener('click', openNewMonthModal);
  document.getElementById('btn-create-first-month').addEventListener('click', openNewMonthModal);

  function renderIncomesView() {
    if (!state.monthData) {
      document.getElementById('income-total-val').textContent = window.Format.vnd(null);
      document.getElementById('income-list').textContent = '';
      document.getElementById('btn-add-income').classList.remove('hidden');
      return;
    }
    document.getElementById('income-total-val').textContent = window.Format.vnd(state.monthData.summary.total_income);
    var listEl = document.getElementById('income-list');
    listEl.textContent = '';

    var locked = isCurrentMonthLocked();
    document.getElementById('btn-add-income').classList.toggle('hidden', locked);

    state.monthData.incomes.forEach(function (inc) {
      var row = document.createElement('div');
      row.className = 'expense-row';
      var readOnly = locked || inc.is_carry_over;

      var info = document.createElement('div');
      info.className = 'row-click-area';
      if (!readOnly) info.addEventListener('click', function () { openIncomeModal(inc); });

      var main = document.createElement('div'); main.className = 'row-main';
      var n = document.createElement('div'); n.className = 'row-name'; n.textContent = inc.name;
      main.appendChild(n);
      if (inc.is_carry_over) {
        var sub = document.createElement('div'); sub.className = 'row-sub';
        sub.textContent = 'Chốt tự động, không sửa được';
        main.appendChild(sub);
      }
      var a = document.createElement('div');
      a.className = 'row-amount' + (inc.amount === null ? ' is-empty' : '') + (inc.amount < 0 ? ' is-negative' : '');
      a.textContent = window.Format.vnd(inc.amount);
      info.appendChild(main); info.appendChild(a);

      if (readOnly) {
        row.appendChild(info);
        listEl.appendChild(row);
        return;
      }

      var delBtn = document.createElement('button');
      delBtn.type = 'button'; delBtn.className = 'btn-danger btn-sm'; delBtn.textContent = 'Xóa';
      var delTracker = makeRequestTracker();
      delBtn.addEventListener('click', async function () {
        if (!confirm('Xóa nguồn tiền "' + inc.name + '"?')) return;
        setSaveStatus('saving', 'Đang xóa...');
        var res = await lockedCall(delBtn, delTracker, 'income_delete', { id: inc.id }, '...');
        if (!res) return;
        if (res.ok) {
          state.monthData = res.data;
          renderMonthView();
          renderIncomesView();
          setSaveStatus('saved', 'Đã xóa');
        } else {
          setSaveStatus('error', res.error.message);
        }
      });

      row.appendChild(info); row.appendChild(delBtn);
      listEl.appendChild(row);
    });
  }

  function openIncomeModal(existing) {
    if (!state.currentMonthId) return alert('Hãy tạo tháng trước.');
    modalTitle.textContent = existing ? 'Sửa nguồn tiền' : 'Thêm nguồn tiền';
    modalBody.textContent = ''; modalActions.textContent = '';

    var f1 = document.createElement('div'); f1.className = 'field';
    var l1 = document.createElement('label'); l1.textContent = 'Tên nguồn tiền';
    var nameInp = document.createElement('input'); nameInp.type = 'text';
    nameInp.value = existing ? existing.name : '';
    f1.appendChild(l1); f1.appendChild(nameInp);

    var f2 = document.createElement('div'); f2.className = 'field';
    var l2 = document.createElement('label'); l2.textContent = 'Số tiền VND';
    var amtInp = createMoneyInput(existing ? existing.amount : null);
    f2.appendChild(l2); f2.appendChild(amtInp);

    var errLine = document.createElement('p'); errLine.style.color = 'var(--status-error)';
    modalBody.appendChild(f1); modalBody.appendChild(f2); modalBody.appendChild(errLine);

    var btnCancel = document.createElement('button'); btnCancel.type = 'button'; btnCancel.className = 'btn-secondary'; btnCancel.textContent = 'Đóng';
    btnCancel.addEventListener('click', closeModal);

    var btnSave = document.createElement('button'); btnSave.type = 'button'; btnSave.className = 'btn-primary'; btnSave.textContent = 'Lưu';
    var tracker = makeRequestTracker();
    btnSave.addEventListener('click', async function () {
      errLine.textContent = '';
      if (!nameInp.value.trim()) { errLine.textContent = 'Vui lòng nhập tên nguồn tiền.'; return; }
      setSaveStatus('saving', 'Đang lưu...');
      var res = await lockedCall(btnSave, tracker, 'income_upsert', {
        id: existing ? existing.id : undefined,
        version: existing ? existing.version : undefined,
        month_id: state.currentMonthId,
        name: nameInp.value,
        amount: window.Format.parseVndInput(amtInp.value)
      });
      if (!res) return;
      if (res.ok) {
        state.monthData = res.data;
        renderMonthView();
        renderIncomesView();
        setSaveStatus('saved', 'Đã lưu');
        closeModal();
      } else {
        errLine.textContent = res.error.message;
        setSaveStatus('error', res.error.message);
      }
    });
    modalActions.appendChild(btnCancel); modalActions.appendChild(btnSave);
    modalBackdrop.classList.remove('hidden');
  }

  document.getElementById('btn-add-income').addEventListener('click', function () { openIncomeModal(null); });
  document.getElementById('btn-goto-incomes').addEventListener('click', function () { switchTab('incomes'); });

  async function loadTemplates() {
    var res = await window.ApiClient.call('template_list', {});
    if (res.ok) {
      state.templates = res.data.templates;
      renderTemplatesView();
    } else {
      setSaveStatus('error', 'Không tải được khoản mẫu: ' + res.error.message, loadTemplates);
    }
  }

  function normalizeName(s) {
    return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  // Tên khoản mẫu không được trùng (không phân biệt hoa/thường, khoảng trắng thừa)
  function findDuplicateTemplate(name, exceptId) {
    var key = normalizeName(name);
    return state.templates.filter(function (t) {
      return t.id !== exceptId && normalizeName(t.name) === key;
    })[0] || null;
  }

  var templateBusy = false;

  // Chạy 1 thao tác trên danh sách khoản mẫu; khóa cả danh sách để tránh bấm chồng lên nhau
  async function runTemplateAction(action, data, okText) {
    if (templateBusy) return;
    templateBusy = true;
    document.getElementById('template-list').classList.add('is-busy');
    setSaveStatus('saving', 'Đang lưu...');
    var res = await window.ApiClient.call(action, data);
    templateBusy = false;
    document.getElementById('template-list').classList.remove('is-busy');
    if (res.ok) {
      setSaveStatus('saved', okText || 'Đã lưu');
      if (res.data && res.data.templates) {
        state.templates = res.data.templates;
        renderTemplatesView();
      } else {
        await loadTemplates();
      }
    } else if (res.error.code === 'CONFLICT_VERSION' || res.error.code === 'NOT_FOUND') {
      // Dữ liệu đã đổi ở nơi khác: thử lại vô ích, tải lại danh sách mới nhất
      setSaveStatus('error', res.error.message + ' Đã tải lại danh sách.');
      await loadTemplates();
    } else {
      setSaveStatus('error', res.error.message, function () { runTemplateAction(action, data, okText); });
    }
  }

  function makeSmallBtn(text, cls, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = (cls || 'btn-secondary') + ' btn-sm';
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }

  function renderTemplatesView() {
    var listEl = document.getElementById('template-list');
    listEl.textContent = '';
    var last = state.templates.length - 1;
    state.templates.forEach(function (tpl, idx) {
      var row = document.createElement('div');
      row.className = 'expense-row' + (tpl.is_active ? '' : ' is-paid');

      var main = document.createElement('div'); main.className = 'row-main';
      var n = document.createElement('div'); n.className = 'row-name'; n.textContent = tpl.name;
      var s = document.createElement('div'); s.className = 'row-sub'; s.textContent = tpl.is_active ? 'Đang dùng' : 'Đang ẩn';
      main.appendChild(n); main.appendChild(s);

      var acts = document.createElement('div'); acts.className = 'row-actions';
      if (idx > 0) {
        acts.appendChild(makeSmallBtn('↑', 'btn-secondary', function () { moveTemplate(idx, -1); }));
      }
      if (idx < last) {
        acts.appendChild(makeSmallBtn('↓', 'btn-secondary', function () { moveTemplate(idx, 1); }));
      }
      acts.appendChild(makeSmallBtn('Sửa', 'btn-secondary', function () { openTemplateModal(tpl); }));
      acts.appendChild(makeSmallBtn(tpl.is_active ? 'Ẩn' : 'Hiện', 'btn-secondary', function () {
        runTemplateAction('template_hide', { id: tpl.id, is_active: !tpl.is_active, version: tpl.version },
          tpl.is_active ? 'Đã ẩn' : 'Đã hiện');
      }));
      acts.appendChild(makeSmallBtn('Xóa', 'btn-danger', function () {
        if (!confirm('Xóa hẳn khoản mẫu "' + tpl.name + '"?\nCác tháng đã tạo không bị ảnh hưởng.')) return;
        runTemplateAction('template_delete', { id: tpl.id }, 'Đã xóa');
      }));

      row.appendChild(main); row.appendChild(acts);
      listEl.appendChild(row);
    });
  }

  function moveTemplate(idx, dir) {
    var target = idx + dir;
    if (target < 0 || target >= state.templates.length) return;
    var arr = state.templates.slice();
    var tmp = arr[idx]; arr[idx] = arr[target]; arr[target] = tmp;
    runTemplateAction('template_reorder', {
      ordered_ids: arr.map(function (t) { return t.id; })
    }, 'Đã đổi thứ tự');
  }

  // existing = null: thêm mới; có giá trị: sửa tên
  function openTemplateModal(existing) {
    modalTitle.textContent = existing ? 'Sửa tên khoản mẫu' : 'Thêm khoản mẫu';
    modalBody.textContent = ''; modalActions.textContent = '';
    var f = document.createElement('div'); f.className = 'field';
    var l = document.createElement('label'); l.textContent = 'Tên khoản';
    var inp = document.createElement('input'); inp.type = 'text';
    inp.value = existing ? existing.name : '';
    f.appendChild(l); f.appendChild(inp);
    var errLine = document.createElement('p'); errLine.style.color = 'var(--status-error)';
    modalBody.appendChild(f); modalBody.appendChild(errLine);
    var hint = document.createElement('p'); hint.className = 'sub-text';
    if (existing) {
      hint.textContent = 'Đổi tên chỉ áp dụng cho các tháng tạo sau này, không đổi tên các tháng đã có.';
    } else if (state.currentMonthId && !isCurrentMonthLocked()) {
      hint.textContent = 'Khoản này sẽ được thêm ngay vào ' + window.Format.monthLabel(state.currentMonthId) +
        ' (số tiền để Chưa nhập) và các tháng tạo sau.';
    } else {
      hint.textContent = 'Khoản này sẽ có trong các tháng tạo sau.';
    }
    modalBody.appendChild(hint);

    var btnCancel = document.createElement('button'); btnCancel.type = 'button'; btnCancel.className = 'btn-secondary'; btnCancel.textContent = 'Đóng';
    btnCancel.addEventListener('click', closeModal);
    var btnSave = document.createElement('button'); btnSave.type = 'button'; btnSave.className = 'btn-primary'; btnSave.textContent = 'Lưu';
    var tracker = makeRequestTracker();
    btnSave.addEventListener('click', async function () {
      errLine.textContent = '';
      var name = inp.value.trim().replace(/\s+/g, ' ');
      if (!name) { errLine.textContent = 'Tên khoản không được để trống.'; return; }
      var dup = findDuplicateTemplate(name, existing ? existing.id : null);
      if (dup) { errLine.textContent = 'Đã có khoản mẫu "' + dup.name + '". Vui lòng chọn tên khác.'; return; }
      if (existing && name === existing.name) { closeModal(); return; }

      var data = existing
        ? { id: existing.id, version: existing.version, name: name }
        : { name: name, month_id: state.currentMonthId || undefined };
      var res = await lockedCall(btnSave, tracker, 'template_upsert', data);
      if (!res) return;
      if (res.ok) {
        closeModal();
        var added = res.data && res.data.added_to_month;
        var note = res.data && res.data.add_note;
        if (added) {
          if (added === state.currentMonthId) await loadMonth(added);
          setSaveStatus('saved', 'Đã thêm khoản mẫu và đưa vào ' + window.Format.monthLabel(added));
        } else {
          setSaveStatus('saved', note ? 'Đã lưu khoản mẫu. ' + note : 'Đã lưu');
        }
        await loadTemplates();
      } else {
        errLine.textContent = res.error.message;
      }
    });
    modalActions.appendChild(btnCancel); modalActions.appendChild(btnSave);
    modalBackdrop.classList.remove('hidden');
    inp.focus();
  }

  document.getElementById('btn-add-template').addEventListener('click', async function () {
    // Đảm bảo có danh sách mới nhất để kiểm tra trùng tên
    if (!state.templates.length) await loadTemplates();
    openTemplateModal(null);
  });

  function switchTab(tab) {
    state.activeTab = tab;
    ['expenses', 'incomes', 'templates', 'settings', 'cards'].forEach(function (t) {
      document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab);
    });
    document.querySelectorAll('.nav-item').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
    });
    if (tab === 'templates') loadTemplates();
    if (tab === 'cards') loadCards();
  }

  document.querySelectorAll('.nav-item').forEach(function (btn) {
    btn.addEventListener('click', function () {
      switchTab(btn.getAttribute('data-tab'));
    });
  });

// --- PHẦN B: THẺ TÍN DỤNG ---
  state.cards = [];
  state.selectedCardId = '';
  state.cardPeriodData = null;

  document.getElementById('btn-goto-cards').addEventListener('click', function () {
    switchTab('cards');
  });
  document.getElementById('btn-back-expenses').addEventListener('click', function () {
    switchTab('expenses');
    if (state.currentMonthId) loadMonth(state.currentMonthId);
  });

  async function loadCards() {
    var res = await window.ApiClient.call('card_list', {});
    if (res.ok) {
      state.cards = res.data.cards;
      renderCardList();
      if (state.selectedCardId && state.currentMonthId) {
        await loadCardPeriod(state.selectedCardId);
      }
    } else {
      setSaveStatus('error', 'Không tải được danh sách thẻ: ' + res.error.message, loadCards);
    }
  }

  function renderCardList() {
    var listEl = document.getElementById('card-list');
    listEl.textContent = '';
    if (state.cards.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'expense-row';
      empty.textContent = 'Chưa có thẻ nào. Bạn vẫn dùng được đầy đủ Phần A.';
      listEl.appendChild(empty);
      return;
    }
    state.cards.forEach(function (c) {
      var row = document.createElement('div');
      row.className = 'expense-row' + (c.is_active ? '' : ' is-paid');

      var info = document.createElement('div');
      info.className = 'row-click-area';
      info.addEventListener('click', function () {
        if (!state.currentMonthId) return alert('Hãy tạo ít nhất 1 tháng trước.');
        state.selectedCardId = c.id;
        loadCardPeriod(c.id);
      });

      var main = document.createElement('div'); main.className = 'row-main';
      var n = document.createElement('div'); n.className = 'row-name';
      n.textContent = c.name + (c.is_active ? '' : ' (Ngừng dùng)');
      var sub = document.createElement('div'); sub.className = 'row-sub';
      var parts = [];
      if (c.statement_day) parts.push('Chốt ngày ' + c.statement_day);
      if (c.due_day) parts.push('Hạn ngày ' + c.due_day);
      if (c.note) parts.push(c.note);
      sub.textContent = parts.join(' • ') || 'Bấm để nhập chi tiêu tháng';
      main.appendChild(n); main.appendChild(sub);
      info.appendChild(main);

      var acts = document.createElement('div'); acts.className = 'row-actions';
      var editBtn = document.createElement('button');
      editBtn.type = 'button'; editBtn.className = 'btn-secondary btn-sm'; editBtn.textContent = 'Sửa';
      editBtn.addEventListener('click', function () { openCardModal(c); });
      acts.appendChild(editBtn);

      if (c.has_history) {
        var hideBtn = document.createElement('button');
        hideBtn.type = 'button'; hideBtn.className = 'btn-secondary btn-sm';
        hideBtn.textContent = c.is_active ? 'Ẩn' : 'Bật';
        var hideTracker = makeRequestTracker();
        hideBtn.addEventListener('click', async function () {
          if (!confirm((c.is_active ? 'Ngừng sử dụng (ẩn) thẻ "' : 'Bật lại thẻ "') + c.name + '"?')) return;
          var r = await lockedCall(hideBtn, hideTracker, 'card_hide', { id: c.id, is_active: !c.is_active, version: c.version }, '...');
          if (!r) return;
          if (r.ok) loadCards();
          else setSaveStatus('error', r.error.message);
        });
        acts.appendChild(hideBtn);
      } else {
        var delBtn = document.createElement('button');
        delBtn.type = 'button'; delBtn.className = 'btn-danger btn-sm'; delBtn.textContent = 'Xóa';
        var delTracker = makeRequestTracker();
        delBtn.addEventListener('click', async function () {
          if (!confirm('Xóa hẳn thẻ "' + c.name + '"?')) return;
          var r = await lockedCall(delBtn, delTracker, 'card_delete', { id: c.id }, '...');
          if (!r) return;
          if (r.ok) {
            if (state.selectedCardId === c.id) {
              state.selectedCardId = '';
              document.getElementById('card-period-box').classList.add('hidden');
            }
            loadCards();
          } else {
            alert(r.error.message);
          }
        });
        acts.appendChild(delBtn);
      }

      row.appendChild(info); row.appendChild(acts);
      listEl.appendChild(row);
    });
  }

  // '' -> null, số nguyên 1..31 -> số, còn lại -> false (không hợp lệ)
  function parseOptionalDay(str) {
    var s = String(str || '').trim();
    if (s === '') return null;
    if (!/^\d{1,2}$/.test(s)) return false;
    var n = Number(s);
    return (n >= 1 && n <= 31) ? n : false;
  }

  var SENSITIVE_MSG = 'Có vẻ bạn đang nhập số thẻ / dãy số dài. App không lưu số thẻ, CVV, hạn thẻ, mật khẩu hay OTP — hãy xóa phần đó.';

  // Chặn dãy từ 12 chữ số trở lên (có thể cách bởi dấu cách / gạch), giống số thẻ
  function looksSensitive(text) {
    return /\d(?:[ -]?\d){11,}/.test(String(text || ''));
  }

  function openCardModal(existing) {
    modalTitle.textContent = existing ? 'Sửa thẻ' : 'Thêm thẻ mới';
    modalBody.textContent = ''; modalActions.textContent = '';

    var f1 = document.createElement('div'); f1.className = 'field';
    var l1 = document.createElement('label'); l1.textContent = 'Tên thẻ (bắt buộc)';
    var nameInp = document.createElement('input'); nameInp.type = 'text';
    nameInp.value = existing ? existing.name : '';
    f1.appendChild(l1); f1.appendChild(nameInp);

    var f2 = document.createElement('div'); f2.className = 'field';
    var l2 = document.createElement('label'); l2.textContent = 'Ngày chốt sao kê (1-31, tham khảo)';
    var stmtInp = document.createElement('input'); stmtInp.type = 'number'; stmtInp.inputMode = 'numeric';
    stmtInp.value = (existing && existing.statement_day) ? String(existing.statement_day) : '';
    f2.appendChild(l2); f2.appendChild(stmtInp);

    var f3 = document.createElement('div'); f3.className = 'field';
    var l3 = document.createElement('label'); l3.textContent = 'Ngày đến hạn (1-31, tham khảo)';
    var dueInp = document.createElement('input'); dueInp.type = 'number'; dueInp.inputMode = 'numeric';
    dueInp.value = (existing && existing.due_day) ? String(existing.due_day) : '';
    f3.appendChild(l3); f3.appendChild(dueInp);

    var f4 = document.createElement('div'); f4.className = 'field';
    var l4 = document.createElement('label'); l4.textContent = 'Ghi chú (không lưu số thẻ, CVV, OTP)';
    var noteInp = document.createElement('input'); noteInp.type = 'text';
    noteInp.value = existing ? (existing.note || '') : '';
    f4.appendChild(l4); f4.appendChild(noteInp);

    var errLine = document.createElement('p'); errLine.style.color = 'var(--status-error)';
    modalBody.appendChild(f1); modalBody.appendChild(f2); modalBody.appendChild(f3); modalBody.appendChild(f4); modalBody.appendChild(errLine);

    var btnCancel = document.createElement('button'); btnCancel.type = 'button'; btnCancel.className = 'btn-secondary'; btnCancel.textContent = 'Đóng';
    btnCancel.addEventListener('click', closeModal);
    var btnSave = document.createElement('button'); btnSave.type = 'button'; btnSave.className = 'btn-primary'; btnSave.textContent = 'Lưu';
    var tracker = makeRequestTracker();
    btnSave.addEventListener('click', async function () {
      errLine.textContent = '';
      if (!nameInp.value.trim()) { errLine.textContent = 'Vui lòng nhập tên thẻ.'; return; }
      var stmt = parseOptionalDay(stmtInp.value);
      var due = parseOptionalDay(dueInp.value);
      if (stmt === false || due === false) { errLine.textContent = 'Ngày chốt / đến hạn phải là số nguyên từ 1 đến 31.'; return; }
      if (looksSensitive(nameInp.value) || looksSensitive(noteInp.value)) {
        errLine.textContent = SENSITIVE_MSG;
        return;
      }
      var res = await lockedCall(btnSave, tracker, 'card_upsert', {
        id: existing ? existing.id : undefined,
        version: existing ? existing.version : undefined,
        name: nameInp.value,
        statement_day: stmt,
        due_day: due,
        note: noteInp.value
      });
      if (!res) return;
      if (res.ok) { closeModal(); setSaveStatus('saved', 'Đã lưu'); loadCards(); }
      else { errLine.textContent = res.error.message; }
    });
    modalActions.appendChild(btnCancel); modalActions.appendChild(btnSave);
    modalBackdrop.classList.remove('hidden');
  }

  document.getElementById('btn-add-card').addEventListener('click', function () { openCardModal(null); });

  async function loadCardPeriod(cardId) {
    setSaveStatus('saving', 'Đang tải kỳ thẻ...');
    var res = await window.ApiClient.call('card_period_get', { month_id: state.currentMonthId, card_id: cardId });
    if (!res.ok) {
      setSaveStatus('error', res.error.message);
      return;
    }
    state.cardPeriodData = res.data;
    setSaveStatus(null);
    renderCardPeriod();
  }

  function renderCardPeriod() {
    var box = document.getElementById('card-period-box');
    var d = state.cardPeriodData;
    if (!d) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.textContent = '';

    var title = document.createElement('h3');
    title.style.margin = '0 0 8px';
    title.textContent = d.card.name + ' — ' + window.Format.monthLabel(d.month_id);
    box.appendChild(title);

    if (d.is_locked) {
      var lockP = document.createElement('p');
      lockP.className = 'sub-text';
      lockP.textContent = '🔒 Tháng cũ — chỉ xem.';
      box.appendChild(lockP);
      if (!d.period) {
        var none = document.createElement('p'); none.className = 'sub-text';
        none.textContent = 'Thẻ này không liên kết khoản nào trong tháng.';
        box.appendChild(none);
        return;
      }
      var info = document.createElement('p'); info.className = 'sub-text';
      info.textContent = 'Khoản: ' + (d.linked_item ? d.linked_item.name : '') + ' • Chế độ: ' +
        (d.period.mode === 'detail' ? 'Chi tiết' : 'Tổng') + ' • Số tiền: ' +
        window.Format.vnd(d.linked_item ? d.linked_item.amount : null);
      box.appendChild(info);
      (d.period.mode === 'detail' ? d.transactions : []).forEach(function (tx) {
        var r = document.createElement('div'); r.className = 'expense-row';
        var m = document.createElement('div'); m.className = 'row-main';
        var nm = document.createElement('div'); nm.className = 'row-name'; nm.textContent = tx.description || '(Không mô tả)';
        var sb = document.createElement('div'); sb.className = 'row-sub';
        sb.textContent = (tx.tx_date ? window.Format.dateVN(tx.tx_date) : '') + (tx.note ? ' • ' + tx.note : '');
        m.appendChild(nm); if (sb.textContent) m.appendChild(sb);
        var am = document.createElement('div'); am.className = 'row-amount'; am.textContent = window.Format.vnd(tx.amount);
        r.appendChild(m); r.appendChild(am); box.appendChild(r);
      });
      return;
    }

    if (!d.period && !d.card.is_active) {
      var off = document.createElement('p');
      off.className = 'sub-text';
      off.textContent = 'Thẻ này đã ngừng dùng nên không liên kết thêm khoản mới. Bấm "Bật" ở danh sách thẻ nếu muốn dùng lại.';
      box.appendChild(off);
      return;
    }

    if (!d.period) {
      var p = document.createElement('p');
      p.className = 'sub-text';
      p.textContent = 'Chọn 1 khoản có sẵn trong tháng để liên kết với thẻ này (hoặc tạo khoản mới):';
      box.appendChild(p);

      var sel = document.createElement('select');
      sel.className = 'month-select';
      sel.style.width = '100%';
      sel.style.marginBottom = '10px';
      d.unlinked_items.forEach(function (it) {
        var opt = document.createElement('option');
        opt.value = it.id;
        opt.textContent = it.name + ' (' + window.Format.vnd(it.amount) + ')';
        sel.appendChild(opt);
      });
      box.appendChild(sel);

      var acts = document.createElement('div');
      acts.style.display = 'flex'; acts.style.flexDirection = 'column'; acts.style.gap = '8px';
      if (d.unlinked_items.length > 0) {
        var linkBtn = document.createElement('button');
        linkBtn.type = 'button'; linkBtn.className = 'btn-primary';
        linkBtn.textContent = 'Liên kết khoản đã chọn';
        var linkTracker = makeRequestTracker();
        linkBtn.addEventListener('click', async function () {
          var r = await lockedCall(linkBtn, linkTracker, 'card_link_item', {
            month_id: d.month_id, card_id: d.card.id, month_item_id: sel.value
          });
          if (!r) return;
          if (r.ok) { state.cardPeriodData = r.data; renderCardPeriod(); await loadCardsListOnly(); setSaveStatus('saved', 'Đã liên kết'); }
          else setSaveStatus('error', r.error.message);
        });
        acts.appendChild(linkBtn);
      }
      var newBtn = document.createElement('button');
      newBtn.type = 'button'; newBtn.className = 'btn-secondary';
      newBtn.textContent = '+ Tạo khoản mới "' + d.card.name + '"';
      var newTracker = makeRequestTracker();
      newBtn.addEventListener('click', async function () {
        var r = await lockedCall(newBtn, newTracker, 'card_link_item', {
          month_id: d.month_id, card_id: d.card.id, create_new_item: true
        });
        if (!r) return;
        if (r.ok) { state.cardPeriodData = r.data; renderCardPeriod(); await loadCardsListOnly(); setSaveStatus('saved', 'Đã tạo khoản'); }
        else setSaveStatus('error', r.error.message);
      });
      acts.appendChild(newBtn);
      box.appendChild(acts);
      return;
    }

    var linkedInfo = document.createElement('p');
    linkedInfo.className = 'sub-text';
    linkedInfo.textContent = 'Đang liên kết khoản: ' + (d.linked_item ? d.linked_item.name : '') +
      ' • Tổng hiện tại: ' + window.Format.vnd(d.linked_item ? d.linked_item.amount : null);
    box.appendChild(linkedInfo);

    var unlinkBtn = document.createElement('button');
    unlinkBtn.type = 'button'; unlinkBtn.className = 'btn-danger btn-sm';
    unlinkBtn.style.marginBottom = '12px';
    unlinkBtn.textContent = 'Hủy liên kết';
    var unlinkTracker = makeRequestTracker();
    unlinkBtn.addEventListener('click', function () { unlinkCard(d, unlinkBtn, unlinkTracker); });
    box.appendChild(unlinkBtn);

    // Chuyển chế độ Total <-> Detail
    var modeRow = document.createElement('div');
    modeRow.className = 'quick-actions';
    modeRow.style.marginBottom = '14px';

    var btnTotal = document.createElement('button');
    btnTotal.type = 'button';
    btnTotal.className = d.period.mode === 'total' ? 'btn-primary' : 'btn-secondary';
    btnTotal.textContent = 'Nhập tổng';
    btnTotal.addEventListener('click', function () {
      if (d.period.mode === 'total') return;
      var msg = 'Chuyển sang Nhập tổng: khoản sẽ dùng số tổng nhập tay (' + window.Format.vnd(d.period.manual_total) +
        '). Các dòng chi tiết vẫn được giữ nhưng không tính. Xác nhận?';
      if (!confirm(msg)) return;
      switchCardMode(d.period, 'total', modeRow);
    });

    var btnDetail = document.createElement('button');
    btnDetail.type = 'button';
    btnDetail.className = d.period.mode === 'detail' ? 'btn-primary' : 'btn-secondary';
    btnDetail.textContent = 'Nhập chi tiết';
    btnDetail.addEventListener('click', function () {
      if (d.period.mode === 'detail') return;
      var msg = 'Chuyển sang Nhập chi tiết: khoản sẽ dùng tổng các dòng chi tiết (' + window.Format.vnd(d.detail_total) +
        '). Số tổng nhập tay (' + window.Format.vnd(d.period.manual_total) + ') vẫn được giữ để dùng lại khi chuyển về. Xác nhận?';
      if (!confirm(msg)) return;
      switchCardMode(d.period, 'detail', modeRow);
    });

    modeRow.appendChild(btnTotal); modeRow.appendChild(btnDetail);
    box.appendChild(modeRow);

    if (d.period.mode === 'total') {
      var f = document.createElement('div'); f.className = 'field';
      var l = document.createElement('label'); l.textContent = 'Tổng tiền thẻ tháng này (để trống = Chưa nhập)';
      var inp = createMoneyInput(d.period.manual_total);
      f.appendChild(l); f.appendChild(inp); box.appendChild(f);

      var saveTotalBtn = document.createElement('button');
      saveTotalBtn.type = 'button'; saveTotalBtn.className = 'btn-primary'; saveTotalBtn.style.width = '100%';
      saveTotalBtn.textContent = 'Lưu tổng thẻ';
      var totalTracker = makeRequestTracker();
      saveTotalBtn.addEventListener('click', async function () {
        setSaveStatus('saving', 'Đang lưu...');
        var r = await lockedCall(saveTotalBtn, totalTracker, 'card_period_set_total', {
          period_id: d.period.id,
          version: d.period.version,
          manual_total: window.Format.parseVndInput(inp.value)
        });
        if (!r) return;
        if (r.ok) { state.cardPeriodData = r.data; renderCardPeriod(); setSaveStatus('saved', 'Đã lưu'); }
        else setSaveStatus('error', r.error.message);
      });
      box.appendChild(saveTotalBtn);
    } else {
      var addTxBtn = document.createElement('button');
      addTxBtn.type = 'button'; addTxBtn.className = 'btn-primary'; addTxBtn.style.width = '100%'; addTxBtn.style.marginBottom = '10px';
      addTxBtn.textContent = '+ Thêm dòng chi tiết';
      addTxBtn.addEventListener('click', function () { openTxModal(d.period.id, null); });
      box.appendChild(addTxBtn);

      if (d.transactions.length === 0) {
        var emptyTx = document.createElement('p');
        emptyTx.className = 'sub-text';
        emptyTx.textContent = 'Chưa có dòng nào (= Chưa nhập).';
        box.appendChild(emptyTx);
      } else {
        d.transactions.forEach(function (tx) {
          var row = document.createElement('div'); row.className = 'expense-row';
          var info = document.createElement('div'); info.className = 'row-click-area';
          info.addEventListener('click', function () { openTxModal(d.period.id, tx); });
          var main = document.createElement('div'); main.className = 'row-main';
          var nm = document.createElement('div'); nm.className = 'row-name'; nm.textContent = tx.description || '(Không mô tả)';
          var sb = document.createElement('div'); sb.className = 'row-sub';
          sb.textContent = (tx.tx_date ? window.Format.dateVN(tx.tx_date) : '') + (tx.note ? ' • ' + tx.note : '');
          main.appendChild(nm); if (sb.textContent) main.appendChild(sb);
          var am = document.createElement('div'); am.className = 'row-amount'; am.textContent = window.Format.vnd(tx.amount);
          info.appendChild(main); info.appendChild(am);

          var del = document.createElement('button');
          del.type = 'button'; del.className = 'btn-danger btn-sm'; del.textContent = 'Xóa';
          var delTxTracker = makeRequestTracker();
          del.addEventListener('click', async function () {
            if (!confirm('Xóa dòng chi tiết này?')) return;
            var r = await lockedCall(del, delTxTracker, 'card_tx_delete', { id: tx.id }, '...');
            if (!r) return;
            if (r.ok) { state.cardPeriodData = r.data; renderCardPeriod(); setSaveStatus('saved', 'Đã xóa'); }
            else setSaveStatus('error', r.error.message);
          });
          row.appendChild(info); row.appendChild(del);
          box.appendChild(row);
        });
      }
    }
  }

  // Hủy liên kết: xóa số tổng + dòng chi tiết của thẻ trong tháng, khoản về "Chưa nhập".
  // Chỉ hỏi xác nhận khi đã có dữ liệu.
  async function unlinkCard(d, btn, tracker) {
    var itemName = d.linked_item ? d.linked_item.name : '';
    var hasData = d.period.manual_total !== null || d.transactions.length > 0 ||
      (d.linked_item && d.linked_item.amount !== null);
    if (hasData) {
      var parts = [];
      if (d.period.manual_total !== null) parts.push('số tổng ' + window.Format.vnd(d.period.manual_total));
      if (d.transactions.length > 0) parts.push(d.transactions.length + ' dòng chi tiết');
      var msg = 'Thẻ "' + d.card.name + '" đã có dữ liệu trong ' + window.Format.monthLabel(d.month_id) +
        (parts.length ? ' (' + parts.join(', ') + ')' : '') + '.\n\nHủy liên kết sẽ XÓA HẾT dữ liệu này và đưa khoản "' +
        itemName + '" về Chưa nhập. Bạn có chắc chắn xóa?';
      if (!confirm(msg)) return;
    }
    setSaveStatus('saving', 'Đang hủy liên kết...');
    var r = await lockedCall(btn, tracker, 'card_unlink_item', { period_id: d.period.id, version: d.period.version }, '...');
    if (!r) return;
    if (!r.ok) { setSaveStatus('error', r.error.message); return; }
    state.cardPeriodData = r.data;
    renderCardPeriod();
    await loadCardsListOnly();
    setSaveStatus('saved', 'Đã hủy liên kết "' + itemName + '"');
  }

  // Tải lại danh sách thẻ (để cập nhật nút Xóa/Ẩn) mà không tải lại kỳ thẻ
  async function loadCardsListOnly() {
    var res = await window.ApiClient.call('card_list', {});
    if (res.ok) { state.cards = res.data.cards; renderCardList(); }
  }

  var switchingMode = false;

  async function switchCardMode(period, mode, modeRow) {
    if (switchingMode) return;
    switchingMode = true;
    if (modeRow) modeRow.classList.add('is-busy');
    setSaveStatus('saving', 'Đang chuyển chế độ...');
    var r = await window.ApiClient.call('card_period_switch_mode', {
      period_id: period.id, version: period.version, mode: mode
    });
    switchingMode = false;
    if (modeRow) modeRow.classList.remove('is-busy');
    if (r.ok) { state.cardPeriodData = r.data; renderCardPeriod(); setSaveStatus('saved', 'Đã lưu'); }
    else setSaveStatus('error', r.error.message);
  }

  async function runWithLock(btn, loadingText, fn) {
    if (btn.disabled) return;
    var oldText = btn.textContent;
    btn.disabled = true;
    if (loadingText) btn.textContent = loadingText;
    try {
      await fn();
    } finally {
      btn.disabled = false;
      if (loadingText) btn.textContent = oldText;
    }
  }

  // Ngày hôm nay theo giờ máy (toISOString dùng UTC nên trước 7h sáng ở VN sẽ ra ngày hôm trước)
  function todayLocal() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function openTxModal(periodId, existing) {
    modalTitle.textContent = existing ? 'Sửa dòng chi tiết' : 'Thêm dòng chi tiết';
    modalBody.textContent = ''; modalActions.textContent = '';

    var f1 = document.createElement('div'); f1.className = 'field';
    var l1 = document.createElement('label'); l1.textContent = 'Số tiền (bắt buộc)';
    var amtInp = createMoneyInput(existing ? existing.amount : null);
    f1.appendChild(l1); f1.appendChild(amtInp);

    var f2 = document.createElement('div'); f2.className = 'field';
    var l2 = document.createElement('label'); l2.textContent = 'Mô tả';
    var descInp = document.createElement('input'); descInp.type = 'text';
    descInp.value = existing ? (existing.description || '') : '';
    f2.appendChild(l2); f2.appendChild(descInp);

    var f3 = document.createElement('div'); f3.className = 'field';
    var l3 = document.createElement('label'); l3.textContent = 'Ngày chi tiêu';
    var dateInp = document.createElement('input'); dateInp.type = 'date';
    dateInp.value = existing && existing.tx_date ? existing.tx_date : todayLocal();
    f3.appendChild(l3); f3.appendChild(dateInp);

    var f4 = document.createElement('div'); f4.className = 'field';
    var l4 = document.createElement('label'); l4.textContent = 'Ghi chú';
    var noteInp = document.createElement('input'); noteInp.type = 'text';
    noteInp.value = existing ? (existing.note || '') : '';
    f4.appendChild(l4); f4.appendChild(noteInp);

    var errLine = document.createElement('p'); errLine.style.color = 'var(--status-error)';
    modalBody.appendChild(f1); modalBody.appendChild(f2); modalBody.appendChild(f3); modalBody.appendChild(f4); modalBody.appendChild(errLine);

    var btnCancel = document.createElement('button'); btnCancel.type = 'button'; btnCancel.className = 'btn-secondary'; btnCancel.textContent = 'Đóng';
    btnCancel.addEventListener('click', closeModal);
    var btnSave = document.createElement('button'); btnSave.type = 'button'; btnSave.className = 'btn-primary'; btnSave.textContent = 'Lưu';
    var tracker = makeRequestTracker();
    btnSave.addEventListener('click', async function () {
      errLine.textContent = '';
      var amt = window.Format.parseVndInput(amtInp.value);
      if (amt === null) { errLine.textContent = 'Vui lòng nhập số tiền.'; return; }
      if (looksSensitive(descInp.value) || looksSensitive(noteInp.value)) { errLine.textContent = SENSITIVE_MSG; return; }
      var r = await lockedCall(btnSave, tracker, 'card_tx_upsert', {
        id: existing ? existing.id : undefined,
        version: existing ? existing.version : undefined,
        period_id: periodId,
        amount: amt,
        description: descInp.value,
        tx_date: dateInp.value,
        note: noteInp.value
      });
      if (!r) return;
      if (r.ok) {
        closeModal();
        state.cardPeriodData = r.data;
        renderCardPeriod();
        setSaveStatus('saved', 'Đã lưu');
      } else {
        errLine.textContent = r.error.message;
      }
    });
    modalActions.appendChild(btnCancel); modalActions.appendChild(btnSave);
    modalBackdrop.classList.remove('hidden');
  }

  function initGoogleButton(retries) {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      window.google.accounts.id.initialize({
        client_id: window.APP_CONFIG.GOOGLE_CLIENT_ID,
        callback: handleGoogleCredential
      });
      window.google.accounts.id.renderButton(
        document.getElementById('google-btn'),
        { theme: 'outline', size: 'large', width: 280 }
      );
      return;
    }
    if (retries > 0) setTimeout(function () { initGoogleButton(retries - 1); }, 300);
  }

  window.addEventListener('load', function () {
    checkSession();
    initGoogleButton(20);
  });

  document.getElementById('btn-backup').addEventListener('click', function () {
    var btn = document.getElementById('btn-backup');
    var st = document.getElementById('backup-status');
    runWithLock(btn, 'Đang sao lưu...', async function () {
      st.textContent = '';
      try {
        var res = await window.ApiClient.call('backup_create', {});
        if (res.ok) {
          st.textContent = 'Đã lưu bản sao "' + res.data.file_name + '" vào thư mục 1Money_Backups trên Google Drive.';
        } else {
          st.textContent = 'Lỗi sao lưu: ' + (res.error ? res.error.message : 'Không rõ');
        }
      } catch (err) {
        st.textContent = 'Lỗi sao lưu: ' + err.message;
      }
    });
  });
})();
