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
    if (state.activeTab === 'investments') { state.invDetailId = ''; loadInvestments(); }
    if (state.activeTab === 'summary') loadSummary();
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
      } else if (item.note || item.savings_link) {
        var n = document.createElement('div');
        n.className = 'row-sub';
        n.textContent = [item.savings_link ? '🏦 Cộng vào sổ tiết kiệm' : '', item.note || '']
          .filter(Boolean).join(' • ');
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

  var ALL_TABS = ['expenses', 'incomes', 'investments', 'summary', 'more', 'templates', 'cards', 'months', 'settings'];
  // Các trang mở từ menu ☰ -> nút ☰ được tô sáng
  var MORE_PAGES = ['templates', 'cards', 'months', 'settings'];

  function switchTab(tab) {
    state.activeTab = tab;
    ALL_TABS.forEach(function (t) {
      document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab);
    });
    var navTab = MORE_PAGES.indexOf(tab) !== -1 ? 'more' : tab;
    document.querySelectorAll('.nav-item').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === navTab);
    });
    window.scrollTo(0, 0);
    if (tab === 'templates') loadTemplates();
    if (tab === 'cards') loadCards();
    if (tab === 'months') renderMonthManageList();
    if (tab === 'investments') { state.invDetailId = ''; loadInvestments(); }
    if (tab === 'summary') loadSummary();
  }

  document.querySelectorAll('[data-back]').forEach(function (btn) {
    btn.addEventListener('click', function () { switchTab('more'); });
  });
  document.querySelectorAll('[data-goto]').forEach(function (el) {
    el.addEventListener('click', function () {
      state.cardsBackTab = 'more';
      switchTab(el.getAttribute('data-goto'));
    });
  });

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
    state.cardsBackTab = 'expenses';
    switchTab('cards');
  });
  document.getElementById('btn-back-expenses').addEventListener('click', function () {
    var back = state.cardsBackTab || 'expenses';
    switchTab(back);
    if (back === 'expenses' && state.currentMonthId) loadMonth(state.currentMonthId);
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

  // ===================== ĐẦU TƯ =====================
  // Quỹ: nhập giá trị đầu tháng, so % với tháng trước gần nhất còn dữ liệu.
  // Sổ tiết kiệm: cộng dồn từ khoản chi cùng tên khi tick. Không hiện số tổng toàn bộ mục đầu tư.
  state.inv = null;
  state.invDetailId = '';

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function fmtPct(p) {
    if (p === null || p === undefined) return '';
    var abs = Math.abs(p).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
    return (p > 0 ? '▲ +' : p < 0 ? '▼ −' : '') + abs + '%';
  }

  function pctClass(p) {
    return p > 0 ? 'pct-up' : p < 0 ? 'pct-down' : '';
  }

  function invEditable() {
    return Boolean(state.inv && state.inv.month_exists && !state.inv.is_locked);
  }

  async function loadInvestments() {
    var res = await window.ApiClient.call('inv_list', { month_id: state.currentMonthId || undefined });
    if (!res.ok) {
      setSaveStatus('error', 'Không tải được mục đầu tư: ' + res.error.message, loadInvestments);
      return;
    }
    state.inv = res.data;
    if (state.invDetailId) await openInvDetail(state.invDetailId);
    else renderInvestments();
  }

  function invRow(opts) {
    var row = el('div', 'expense-row');
    var area = el('div', 'row-click-area');
    if (opts.onClick) area.addEventListener('click', opts.onClick);
    var main = el('div', 'row-main');
    var name = el('div', 'row-name', opts.name);
    if (opts.chip) name.appendChild(el('span', 'chip warn', opts.chip));
    main.appendChild(name);
    if (opts.sub) main.appendChild(el('div', 'row-sub', opts.sub));
    var amt = el('div', 'row-amount' + (opts.amountEmpty ? ' is-empty' : ''), opts.amount);
    if (opts.amountSub) {
      var as = el('div', 'row-sub ' + (opts.amountSubClass || ''), opts.amountSub);
      amt.appendChild(as);
    }
    area.appendChild(main);
    area.appendChild(amt);
    row.appendChild(area);
    if (opts.action) row.appendChild(opts.action);
    return row;
  }

  function renderInvestments() {
    var d = state.inv;
    document.getElementById('inv-main').classList.remove('hidden');
    document.getElementById('inv-detail').classList.add('hidden');
    var alerts = document.getElementById('inv-alerts');
    alerts.textContent = '';
    if (!d) return;
    var monthLabel = window.Format.monthLabel(d.month_id);
    var editable = invEditable();

    var funds = d.funds.filter(function (f) { return f.status === 'active'; });
    var savings = d.savings.filter(function (sv) { return sv.status === 'active'; });
    var closed = d.funds.concat(d.savings).filter(function (x) { return x.status !== 'active'; });

    if (!d.month_exists) addAlert(alerts, 'warn', 'ℹ️ Hãy tạo tháng trước để nhập giá trị quỹ.');
    if (d.is_locked) addAlert(alerts, 'warn', '🔒 ' + monthLabel + ' đã khóa — chỉ xem.');
    var pending = funds.filter(function (f) { return f.needs_update; }).length;
    if (editable && pending > 0) {
      addAlert(alerts, 'warn', 'ℹ️ Nhập giá trị đầu ' + monthLabel + ' cho từng quỹ. Còn ' + pending + ' quỹ chưa cập nhật.');
    }

    // --- Quỹ ---
    document.getElementById('inv-fund-caption').textContent = 'đầu ' + monthLabel;
    var fl = document.getElementById('inv-fund-list');
    fl.textContent = '';
    if (funds.length === 0) fl.appendChild(el('div', 'empty-row', 'Chưa có quỹ nào.'));
    funds.forEach(function (f) {
      var hasVal = f.value !== null;
      var more = el('button', 'btn-secondary btn-sm', '⋯');
      more.type = 'button';
      more.setAttribute('aria-label', 'Chi tiết ' + f.name);
      more.addEventListener('click', function () { openInvDetail(f.id); });
      fl.appendChild(invRow({
        name: f.name,
        chip: f.needs_update ? 'Chưa cập nhật' : '',
        sub: f.prev_month
          ? 'Đầu ' + window.Format.monthLabel(f.prev_month).replace('Tháng ', '') + ': ' + window.Format.vnd(f.prev_value)
          : 'Chưa có tháng trước để so sánh',
        amount: hasVal ? window.Format.vnd(f.value)
          : (f.prev_value !== null ? window.Format.vnd(f.prev_value) + '?' : 'Chưa nhập'),
        amountEmpty: !hasVal,
        amountSub: hasVal ? (fmtPct(f.pct) || '—') : (f.needs_update ? 'gợi ý tháng trước' : ''),
        amountSubClass: pctClass(f.pct),
        onClick: editable ? function () { openFundValueModal(f); } : function () { openInvDetail(f.id); },
        action: more
      }));
    });

    // --- Sổ tiết kiệm ---
    var sl = document.getElementById('inv-savings-list');
    sl.textContent = '';
    if (savings.length === 0) sl.appendChild(el('div', 'empty-row', 'Chưa có sổ nào.'));
    savings.forEach(function (sv) {
      var sub2, cls = '';
      if (sv.month_entry !== null) { sub2 = '+' + window.Format.vnd(sv.month_entry) + ' tháng này ✓'; cls = 'pct-up'; }
      else if (!sv.month_item) sub2 = 'tháng này không có khoản này';
      else if (sv.month_item.amount === null) sub2 = 'chưa nhập số tiền tháng này';
      else sub2 = 'chờ tick ' + window.Format.vnd(sv.month_item.amount);
      sl.appendChild(invRow({
        name: sv.name,
        sub: '🔗 Khoản chi “' + (sv.template_name || sv.name) + '”',
        amount: window.Format.vnd(sv.total),
        amountSub: sub2,
        amountSubClass: cls,
        onClick: function () { openInvDetail(sv.id); }
      }));
    });

    // --- Đã ngừng / tất toán ---
    var cb = document.getElementById('inv-closed-box');
    var cl = document.getElementById('inv-closed-list');
    cl.textContent = '';
    cb.classList.toggle('hidden', closed.length === 0);
    closed.forEach(function (x) {
      cl.appendChild(invRow({
        name: x.name,
        sub: x.kind === 'savings' ? 'Sổ đã tất toán' : 'Quỹ đã ngừng theo dõi',
        amount: '›',
        onClick: function () { openInvDetail(x.id); }
      }));
    });
  }

  // Ô nhập giá trị quỹ đầu tháng: gợi ý số tháng trước, hiện % ngay khi gõ
  function openFundValueModal(f) {
    var monthLabel = window.Format.monthLabel(state.inv.month_id);
    modalTitle.textContent = f.name + ' — đầu ' + monthLabel;
    modalBody.textContent = ''; modalActions.textContent = '';
    var inp = createMoneyInput(f.value);
    var calc = el('div', 'calc-line');

    function updateCalc() {
      var v = window.Format.parseVndInput(inp.value);
      calc.textContent = '';
      if (v === null) { calc.textContent = 'Để trống = chưa nhập giá trị tháng này.'; return; }
      if (f.prev_value === null || f.prev_value === 0) { calc.textContent = 'Chưa có tháng trước để so sánh.'; return; }
      var diff = v - f.prev_value;
      var pct = Math.round(diff / f.prev_value * 10000) / 100;
      calc.appendChild(document.createTextNode('So với đầu ' + window.Format.monthLabel(f.prev_month).replace('Tháng ', '') + ': '));
      calc.appendChild(el('b', pctClass(pct), (diff >= 0 ? '+' : '−') + window.Format.vnd(Math.abs(diff)) + ' (' + fmtPct(pct).replace(/^[▲▼] /, '') + ')'));
    }
    inp.addEventListener('input', updateCalc);

    if (f.prev_value !== null) {
      var sug = el('div', 'suggest-box');
      sug.appendChild(el('span', '', 'Đầu ' + window.Format.monthLabel(f.prev_month).replace('Tháng ', '') + ': ' + window.Format.vnd(f.prev_value)));
      var sb = el('button', 'btn-secondary btn-sm', 'Dùng số này');
      sb.type = 'button';
      sb.addEventListener('click', function () { inp.value = window.Format.dots(f.prev_value); updateCalc(); });
      sug.appendChild(sb);
      modalBody.appendChild(sug);
    }
    var f1 = el('div', 'field');
    f1.appendChild(el('label', '', 'Tổng giá trị đầu tháng (VND)'));
    f1.appendChild(inp);
    modalBody.appendChild(f1);
    modalBody.appendChild(calc);
    var f2 = el('div', 'field');
    f2.appendChild(el('label', '', 'Ghi chú'));
    var note = el('input'); note.type = 'text'; note.placeholder = 'Ví dụ: có góp thêm 2tr';
    note.value = f.value_note || '';
    f2.appendChild(note);
    modalBody.appendChild(f2);
    modalBody.appendChild(el('p', 'note-text', 'Nếu trong tháng có góp thêm tiền vào quỹ thì % này gồm cả tiền góp.'));
    var err = el('p', 'err-line');
    modalBody.appendChild(err);
    updateCalc();

    var btnCancel = el('button', 'btn-secondary', 'Đóng'); btnCancel.type = 'button';
    btnCancel.addEventListener('click', closeModal);
    var btnSave = el('button', 'btn-primary', 'Lưu'); btnSave.type = 'button';
    var tracker = makeRequestTracker();
    btnSave.addEventListener('click', async function () {
      err.textContent = '';
      var res = await lockedCall(btnSave, tracker, 'inv_set_value', {
        investment_id: f.id, month_id: state.inv.month_id,
        value: window.Format.parseVndInput(inp.value), note: note.value
      });
      if (!res) return;
      if (!res.ok) { err.textContent = res.error.message; return; }
      closeModal();
      state.inv = res.data;
      renderInvestments();
      setSaveStatus('saved', 'Đã lưu giá trị ' + f.name);
    });
    modalActions.appendChild(btnCancel); modalActions.appendChild(btnSave);
    modalBackdrop.classList.remove('hidden');
    inp.focus();
  }

  // Tạo / sửa quỹ hoặc sổ. existing: object từ inv_get (khi sửa)
  async function openInvModal(kind, existing) {
    var isSavings = kind === 'savings';
    modalTitle.textContent = (existing ? 'Sửa ' : 'Thêm ') + (isSavings ? 'sổ tiết kiệm' : 'quỹ');
    modalBody.textContent = ''; modalActions.textContent = '';

    var f1 = el('div', 'field');
    f1.appendChild(el('label', '', isSavings ? 'Tên sổ (= tên khoản chi hằng tháng)' : 'Tên quỹ'));
    var nameInp = el('input'); nameInp.type = 'text';
    nameInp.placeholder = isSavings ? 'Ví dụ: TK riêng' : 'Ví dụ: CCQ VESAF';
    nameInp.value = existing ? existing.name : '';
    f1.appendChild(nameInp);
    modalBody.appendChild(f1);

    var hint = el('p', 'note-text');
    var obInp = null;
    if (isSavings) {
      var f2 = el('div', 'field');
      f2.appendChild(el('label', '', 'Số dư ban đầu (VND)'));
      obInp = createMoneyInput(existing ? existing.opening_balance : null);
      f2.appendChild(obInp);
      modalBody.appendChild(f2);
      modalBody.appendChild(hint);
    }
    var f3 = el('div', 'field');
    f3.appendChild(el('label', '', 'Ghi chú'));
    var noteInp = el('input'); noteInp.type = 'text';
    noteInp.value = existing ? (existing.note || '') : '';
    f3.appendChild(noteInp);
    modalBody.appendChild(f3);
    var err = el('p', 'err-line');
    modalBody.appendChild(err);

    // Gợi ý cho sổ mới: ghép khoản mẫu nào, khoản đã tick tháng này có được cộng không (cách 1)
    if (isSavings && !existing) {
      if (!state.templates.length) await loadTemplates();
      var updateHint = function () {
        var key = normalizeName(nameInp.value);
        if (!key) { hint.textContent = 'Số dư ban đầu = số tiền có trong sổ TRƯỚC tháng đang mở.'; return; }
        var tpl = state.templates.filter(function (t) { return normalizeName(t.name) === key; })[0];
        var parts = [];
        parts.push(tpl ? 'Ghép với khoản mẫu “' + tpl.name + '”.' : 'Sẽ tạo khoản mẫu “' + nameInp.value.trim() + '” và thêm vào tháng đang mở.');
        var openMonth = latestYearMonth();
        if (openMonth) {
          parts.push('Số dư ban đầu = số tiền trong sổ TRƯỚC ' + window.Format.monthLabel(openMonth) + '.');
          var md = state.monthData;
          if (tpl && md && md.month && md.month.id === openMonth) {
            var it = md.items.filter(function (x) { return x.template_id === tpl.id; })[0];
            if (it && it.is_paid && it.amount !== null) {
              parts.push('Khoản “' + it.name + '” đã tick tháng này (' + window.Format.vnd(it.amount) + ') sẽ được cộng thêm.');
            }
          }
        }
        hint.textContent = parts.join(' ');
      };
      nameInp.addEventListener('input', updateHint);
      updateHint();
    } else if (isSavings) {
      hint.textContent = 'Đổi tên sổ thì khoản mẫu “' + (existing.template_name || existing.name) + '” cũng đổi theo.';
    }

    var btnCancel = el('button', 'btn-secondary', 'Đóng'); btnCancel.type = 'button';
    btnCancel.addEventListener('click', closeModal);
    var btnSave = el('button', 'btn-primary', 'Lưu'); btnSave.type = 'button';
    var tracker = makeRequestTracker();
    btnSave.addEventListener('click', async function () {
      err.textContent = '';
      if (!nameInp.value.trim()) { err.textContent = 'Vui lòng nhập tên.'; return; }
      var payload = { name: nameInp.value, note: noteInp.value };
      if (existing) { payload.id = existing.id; payload.version = existing.version; }
      else { payload.kind = kind; payload.month_id = state.currentMonthId || undefined; }
      if (isSavings) payload.opening_balance = window.Format.parseVndInput(obInp.value);
      var res = await lockedCall(btnSave, tracker, 'inv_upsert', payload);
      if (!res) return;
      if (!res.ok) { err.textContent = res.error.message; return; }
      closeModal();
      setSaveStatus('saved', existing ? 'Đã lưu' : 'Đã thêm “' + res.data.investment.name + '”');
      state.templates = [];
      // Sổ mới có thể thêm khoản mẫu vào tháng đang xem / đổi tên khoản -> tải lại tháng
      if (isSavings && state.currentMonthId) await loadMonth(state.currentMonthId);
      if (existing) { state.invDetailId = existing.id; }
      await loadInvestments();
    });
    modalActions.appendChild(btnCancel); modalActions.appendChild(btnSave);
    modalBackdrop.classList.remove('hidden');
    nameInp.focus();
  }

  document.getElementById('btn-add-fund').addEventListener('click', function () { openInvModal('fund', null); });
  document.getElementById('btn-add-savings').addEventListener('click', function () { openInvModal('savings', null); });

  // Màn chi tiết: lịch sử + sửa / tất toán (ngừng theo dõi) / xóa
  async function openInvDetail(id) {
    var res = await window.ApiClient.call('inv_get', { id: id });
    if (!res.ok) { setSaveStatus('error', res.error.message); state.invDetailId = ''; renderInvestments(); return; }
    state.invDetailId = id;
    var inv = res.data.investment;
    var history = res.data.history;
    var isSavings = inv.kind === 'savings';
    var active = inv.status === 'active';

    document.getElementById('inv-main').classList.add('hidden');
    document.getElementById('inv-alerts').textContent = '';
    var box = document.getElementById('inv-detail');
    box.classList.remove('hidden');
    box.textContent = '';

    var head = el('div', 'subpage-head');
    var back = el('button', 'btn-secondary btn-sm', '← Quay lại'); back.type = 'button';
    back.addEventListener('click', function () { state.invDetailId = ''; loadInvestments(); });
    head.appendChild(back);
    head.appendChild(el('h2', '', inv.name));
    box.appendChild(head);

    var card = el('section', 'glass summary-card');
    if (isSavings) {
      card.appendChild(el('p', 'summary-label', active ? 'Số tiền cộng dồn' : 'Sổ đã tất toán'));
      card.appendChild(el('p', 'balance-value', active ? window.Format.vnd(inv.total) : window.Format.vnd(0)));
      card.appendChild(el('p', 'note-text', active
        ? '🔗 Cộng từ khoản chi “' + (inv.template_name || inv.name) + '” khi tick đã trả • không tính lãi'
        : 'Tổng lúc tất toán: ' + window.Format.vnd(inv.total) + ' • khoản mẫu đã được ẩn'));
    } else {
      var latest = history[0];
      card.appendChild(el('p', 'summary-label', latest ? 'Giá trị đầu ' + window.Format.monthLabel(latest.month_id) : 'Chưa có giá trị nào'));
      card.appendChild(el('p', 'balance-value', latest ? window.Format.vnd(latest.value) : 'Chưa nhập'));
      if (!active) card.appendChild(el('p', 'note-text', 'Quỹ đã ngừng theo dõi'));
    }
    if (inv.note) card.appendChild(el('p', 'note-text', inv.note));
    box.appendChild(card);

    var list = el('section', 'glass list-card');
    var lh = el('div', 'list-header');
    lh.appendChild(el('h2', '', isSavings ? 'Lịch sử cộng dồn' : 'Lịch sử giá trị'));
    list.appendChild(lh);
    if (history.length === 0 && !(isSavings && inv.opening_balance)) {
      list.appendChild(el('div', 'empty-row', 'Chưa có dữ liệu.'));
    }
    history.forEach(function (h) {
      if (isSavings) {
        var nm = el('div', 'row-name', window.Format.monthLabel(h.month_id));
        if (h.month_deleted) nm.appendChild(el('span', 'chip', 'tháng đã xóa'));
        var r = invRow({ name: '', amount: '+' + window.Format.vnd(h.amount), sub: h.month_deleted ? 'Vẫn giữ trong sổ' : 'Đã tick “' + (inv.template_name || inv.name) + '”' });
        r.querySelector('.row-name').replaceWith(nm);
        list.appendChild(r);
      } else {
        list.appendChild(invRow({
          name: window.Format.monthLabel(h.month_id), sub: h.note || '',
          amount: window.Format.vnd(h.value), amountSub: fmtPct(h.pct) || '—', amountSubClass: pctClass(h.pct)
        }));
      }
    });
    if (isSavings) {
      list.appendChild(invRow({ name: 'Số dư ban đầu', sub: 'Nhập khi tạo sổ', amount: window.Format.vnd(inv.opening_balance || 0) }));
    }
    box.appendChild(list);

    var acts = el('div', '');
    acts.style.display = 'flex'; acts.style.flexDirection = 'column'; acts.style.gap = '10px';
    if (active) {
      if (!isSavings && invEditable()) {
        var setBtn = el('button', 'btn-primary', 'Nhập giá trị đầu ' + window.Format.monthLabel(state.inv.month_id)); setBtn.type = 'button';
        setBtn.addEventListener('click', function () {
          var f = state.inv.funds.filter(function (x) { return x.id === inv.id; })[0];
          if (f) openFundValueModal(f);
        });
        acts.appendChild(setBtn);
      }
      var editBtn = el('button', 'btn-secondary', 'Sửa'); editBtn.type = 'button';
      editBtn.addEventListener('click', function () { openInvModal(inv.kind, inv); });
      acts.appendChild(editBtn);
      var closeBtn = el('button', 'btn-danger', isSavings ? 'Tất toán sổ' : 'Ngừng theo dõi quỹ'); closeBtn.type = 'button';
      var closeTracker = makeRequestTracker();
      closeBtn.addEventListener('click', async function () {
        var msg = isSavings
          ? 'Tất toán sổ “' + inv.name + '” (đang có ' + window.Format.vnd(inv.total) + ')?\n\nSổ sẽ về 0 và ngừng theo dõi, khoản mẫu “' +
            (inv.template_name || inv.name) + '” sẽ bị ẩn (tháng sau không còn dòng này). Lịch sử vẫn xem được.'
          : 'Ngừng theo dõi quỹ “' + inv.name + '”? Lịch sử vẫn xem được.';
        if (!confirm(msg)) return;
        var r = await lockedCall(closeBtn, closeTracker, 'inv_close', { id: inv.id, version: inv.version }, '...');
        if (!r) return;
        if (!r.ok) { setSaveStatus('error', r.error.message); return; }
        setSaveStatus('saved', isSavings ? 'Đã tất toán “' + inv.name + '”' : 'Đã ngừng theo dõi “' + inv.name + '”');
        await loadInvestments();
      });
      acts.appendChild(closeBtn);
    } else {
      var delBtn = el('button', 'btn-danger', 'Xóa hẳn'); delBtn.type = 'button';
      var delTracker = makeRequestTracker();
      delBtn.addEventListener('click', async function () {
        var typed = prompt('Xóa hẳn “' + inv.name + '” và toàn bộ lịch sử? Không khôi phục được.\n\nGõ tên “' + inv.name + '” để xác nhận:');
        if (typed === null) return;
        if (normalizeName(typed) !== normalizeName(inv.name)) { alert('Tên không khớp, chưa xóa gì.'); return; }
        var r = await lockedCall(delBtn, delTracker, 'inv_delete', { id: inv.id, confirm: inv.id }, '...');
        if (!r) return;
        if (!r.ok) { setSaveStatus('error', r.error.message); return; }
        state.invDetailId = '';
        setSaveStatus('saved', 'Đã xóa “' + inv.name + '”');
        await loadInvestments();
      });
      acts.appendChild(delBtn);
    }
    box.appendChild(acts);
  }

  // ===================== TỔNG KẾT =====================
  // Chi tiêu: khoản đã tick của tháng đang chọn so với tháng liền trước còn dữ liệu.
  // Đầu tư: biểu đồ 1 / 3 / 6 tháng cho từng quỹ (giá trị + %) hoặc sổ (số cộng dồn).
  state.sumView = 'expenses';
  state.sumRange = 6;
  state.sumInvId = '';
  state.sum = null;

  var SVG_NS = 'http://www.w3.org/2000/svg';
  function svgEl(parent, tag, attrs, text) {
    var e = document.createElementNS(SVG_NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
  }

  function shortMonth(ym) { return ym.slice(5, 7) + '/' + ym.slice(2, 4); }
  function tr(n) {
    var v = n / 1e6;
    return v.toLocaleString('vi-VN', { maximumFractionDigits: Math.abs(v) < 10 ? 1 : 0 }) + 'tr';
  }

  // Thang chia "đẹp" cho trục y
  function niceScale(min, max, ticks) {
    if (min === max) { var pad = Math.abs(min) * 0.1 || 1; min -= pad; max += pad; }
    var span = max - min;
    var step = Math.pow(10, Math.floor(Math.log10(span / ticks)));
    var err = span / ticks / step;
    if (err >= 7.5) step *= 10; else if (err >= 3.5) step *= 5; else if (err >= 1.5) step *= 2;
    var lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    var out = [];
    for (var v = lo; v <= hi + step / 2; v += step) out.push(v);
    return { lo: lo, hi: hi, ticks: out };
  }

  async function loadSummary() {
    var res = await window.ApiClient.call('summary_get', { month_id: state.currentMonthId || undefined, range: state.sumRange });
    if (!res.ok) { setSaveStatus('error', 'Không tải được tổng kết: ' + res.error.message, loadSummary); return; }
    state.sum = res.data;
    renderSummary();
  }

  function renderSummary() {
    document.querySelectorAll('[data-sum]').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-sum') === state.sumView);
    });
    document.querySelectorAll('[data-range]').forEach(function (b) {
      b.classList.toggle('on', Number(b.getAttribute('data-range')) === state.sumRange);
    });
    document.getElementById('sum-expenses').classList.toggle('hidden', state.sumView !== 'expenses');
    document.getElementById('sum-investments').classList.toggle('hidden', state.sumView !== 'investments');
    if (state.sumView === 'expenses') renderSumExpenses(); else renderSumInvestments();
  }

  document.querySelectorAll('[data-sum]').forEach(function (b) {
    b.addEventListener('click', function () { state.sumView = b.getAttribute('data-sum'); renderSummary(); });
  });
  document.querySelectorAll('[data-range]').forEach(function (b) {
    b.addEventListener('click', function () { state.sumRange = Number(b.getAttribute('data-range')); loadSummary(); });
  });

  function renderSumExpenses() {
    var box = document.getElementById('sum-expenses');
    box.textContent = '';
    var d = state.sum;
    if (!d || !d.month_exists) { box.appendChild(el('div', 'glass empty-row', 'Hãy tạo tháng trước.')); return; }
    var e = d.expenses;
    var label = window.Format.monthLabel(d.month_id);

    var card = el('section', 'glass summary-card');
    card.appendChild(el('p', 'summary-label', 'Tổng đã trả (khoản đã tick) ' + label));
    card.appendChild(el('p', 'balance-value', window.Format.vnd(e.total_this)));
    var cmp = el('p', 'note-text');
    cmp.style.margin = '0';
    if (!e.prev_month) {
      cmp.textContent = 'Chưa có tháng trước để so sánh.';
    } else {
      cmp.appendChild(document.createTextNode('So với ' + window.Format.monthLabel(e.prev_month) +
        (e.prev_is_adjacent ? '' : ' (tháng gần nhất còn dữ liệu)') + ': '));
      var pct = e.total_prev ? Math.round(e.total_diff / e.total_prev * 1000) / 10 : null;
      var txt = (e.total_diff > 0 ? '+' : e.total_diff < 0 ? '−' : '') + window.Format.vnd(Math.abs(e.total_diff)) +
        (pct !== null ? ' (' + (pct > 0 ? '+' : pct < 0 ? '−' : '') + Math.abs(pct).toLocaleString('vi-VN') + '%)' : '');
      cmp.appendChild(el('b', e.total_diff > 0 ? 'spend-up' : e.total_diff < 0 ? 'spend-down' : '', txt));
    }
    card.appendChild(cmp);
    box.appendChild(card);

    var list = el('section', 'glass list-card');
    var lh = el('div', 'list-header');
    lh.appendChild(el('h2', '', 'Từng khoản đã tick'));
    list.appendChild(lh);
    if (e.rows.length === 0) {
      list.appendChild(el('div', 'empty-row', 'Chưa có khoản nào được tick ở ' + label + '.'));
      box.appendChild(list);
      return;
    }
    var lg = el('div', 'legend');
    lg.innerHTML = '';
    var l1 = el('span'); var i1 = el('i'); i1.style.background = 'var(--series-1)'; l1.appendChild(i1); l1.appendChild(document.createTextNode(shortMonth(d.month_id)));
    lg.appendChild(l1);
    if (e.prev_month) {
      var l2 = el('span'); var i2 = el('i'); i2.style.background = 'var(--series-prev)'; l2.appendChild(i2); l2.appendChild(document.createTextNode(shortMonth(e.prev_month)));
      lg.appendChild(l2);
    }
    list.appendChild(lg);

    var max = 0;
    e.rows.forEach(function (r) { max = Math.max(max, r.this_amount, r.prev_amount || 0); });
    e.rows.forEach(function (r) {
      var row = el('div', 'cmp-row');
      var top = el('div', 'cmp-top');
      top.appendChild(el('span', '', r.name));
      top.appendChild(el('b', '', window.Format.vnd(r.this_amount)));
      row.appendChild(top);
      var bars = el('div', 'cmp-bars');
      var b1 = el('div', 'cmp-bar this'); b1.style.width = (max ? r.this_amount / max * 100 : 0) + '%';
      bars.appendChild(b1);
      if (e.prev_month) {
        var b2 = el('div', 'cmp-bar prev'); b2.style.width = (max && r.prev_amount ? r.prev_amount / max * 100 : 0) + '%';
        bars.appendChild(b2);
      }
      row.appendChild(bars);
      if (e.prev_month) {
        var sub = el('div', 'cmp-sub');
        sub.appendChild(el('span', '', r.prev_amount === null ? 'Tháng trước: không có' : 'Tháng trước: ' + window.Format.vnd(r.prev_amount)));
        if (r.prev_amount !== null && r.diff !== 0) {
          sub.appendChild(el('span', r.diff > 0 ? 'spend-up' : 'spend-down', (r.diff > 0 ? '▲ +' : '▼ −') + window.Format.vnd(Math.abs(r.diff))));
        } else if (r.prev_amount !== null) {
          sub.appendChild(el('span', '', 'không đổi'));
        }
        row.appendChild(sub);
      }
      list.appendChild(row);
    });
    box.appendChild(list);
  }

  function renderSumInvestments() {
    var body = document.getElementById('sum-inv-body');
    body.textContent = '';
    var d = state.sum;
    if (!d || !d.month_exists) { body.appendChild(el('div', 'glass empty-row', 'Hãy tạo tháng trước.')); return; }
    if (d.investments.length === 0) {
      body.appendChild(el('div', 'glass empty-row', 'Chưa có quỹ hay sổ tiết kiệm nào. Thêm ở tab Đầu tư.'));
      return;
    }
    if (!d.investments.some(function (x) { return x.id === state.sumInvId; })) state.sumInvId = d.investments[0].id;
    var inv = d.investments.filter(function (x) { return x.id === state.sumInvId; })[0];

    var pick = el('select', 'month-select inv-pick');
    pick.setAttribute('aria-label', 'Chọn quỹ / sổ');
    d.investments.forEach(function (x) {
      var o = el('option', '', (x.kind === 'fund' ? '📈 ' : '🏦 ') + x.name + (x.status === 'active' ? '' : (x.kind === 'fund' ? ' (ngừng theo dõi)' : ' (đã tất toán)')));
      o.value = x.id;
      pick.appendChild(o);
    });
    pick.value = inv.id;
    pick.addEventListener('change', function () { state.sumInvId = pick.value; renderSumInvestments(); });
    body.appendChild(pick);

    var card = el('section', 'glass summary-card chart');
    var isFund = inv.kind === 'fund';
    card.appendChild(el('p', 'summary-label', isFund ? inv.name + ' — giá trị đầu tháng' : inv.name + ' — số cộng dồn cuối tháng'));
    var pts = inv.points;
    var tip = el('p', 'chart-tip');
    if (pts.length === 0) {
      card.appendChild(el('p', 'row-sub', 'Chưa có dữ liệu trong ' + state.sumRange + ' tháng gần nhất.'));
      body.appendChild(card);
      return;
    }
    var svg = document.createElementNS(SVG_NS, 'svg');
    var W = 300, H = 180;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('width', '100%');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Biểu đồ ' + inv.name);
    card.appendChild(svg);
    if (isFund) drawFundChart(svg, pts, W, H, tip); else drawSavingsChart(svg, pts, W, H, tip);
    card.appendChild(tip);
    if (isFund && inv.change) {
      var ch = el('p', 'note-text');
      ch.style.margin = '0';
      ch.appendChild(document.createTextNode(state.sumRange + ' tháng (' + shortMonth(inv.change.from_month) + ' → ' + shortMonth(inv.change.to_month) + '): '));
      ch.appendChild(el('b', pctClass(inv.change.pct), fmtPct(inv.change.pct)));
      ch.appendChild(document.createTextNode(' • ' + window.Format.vnd(inv.change.from) + ' → ' + window.Format.vnd(inv.change.to)));
      card.appendChild(ch);
    }
    body.appendChild(card);

    // Bảng số liệu (xem số chính xác)
    var list = el('section', 'glass list-card');
    var lh = el('div', 'list-header'); lh.appendChild(el('h2', '', 'Số liệu')); list.appendChild(lh);
    pts.slice().reverse().forEach(function (p) {
      list.appendChild(invRow(isFund
        ? { name: window.Format.monthLabel(p.month_id), amount: window.Format.vnd(p.value), amountSub: fmtPct(p.pct) || '—', amountSubClass: pctClass(p.pct) }
        : { name: window.Format.monthLabel(p.month_id), amount: window.Format.vnd(p.total), amountSub: p.added ? '+' + window.Format.vnd(p.added) : 'không cộng', amountSubClass: p.added ? 'pct-up' : '' }));
    });
    body.appendChild(list);
  }

  function drawFundChart(svg, pts, W, H, tip) {
    var L = 36, R = W - 14, T = 22, B = H - 24;
    var vals = pts.map(function (p) { return p.value; });
    var sc = niceScale(Math.min.apply(null, vals), Math.max.apply(null, vals), 3);
    function Y(v) { return B - (B - T) * (v - sc.lo) / (sc.hi - sc.lo); }
    sc.ticks.forEach(function (t) {
      svgEl(svg, 'line', { x1: L, x2: W, y1: Y(t), y2: Y(t), stroke: 'var(--chart-grid)' });
      svgEl(svg, 'text', { x: 0, y: Y(t) + 4 }, tr(t));
    });
    var step = pts.length > 1 ? (R - L - 10) / (pts.length - 1) : 0;
    var xy = pts.map(function (p, i) { return [L + 10 + (pts.length > 1 ? i * step : (R - L - 10) / 2), Y(p.value)]; });
    if (xy.length > 1) {
      svgEl(svg, 'polyline', { points: xy.map(function (q) { return q.join(','); }).join(' '), fill: 'none', stroke: 'var(--series-1)', 'stroke-width': 2, 'stroke-linejoin': 'round' });
    }
    pts.forEach(function (p, i) {
      var q = xy[i];
      svgEl(svg, 'text', { x: q[0], y: H - 6, 'text-anchor': 'middle' }, shortMonth(p.month_id));
      if (p.pct !== null && pts.length <= 7) {
        svgEl(svg, 'text', { x: q[0], y: q[1] - 10, 'text-anchor': 'middle', 'font-weight': 600,
          style: 'fill:' + (p.pct >= 0 ? 'var(--status-success)' : 'var(--status-error)') },
          (p.pct > 0 ? '+' : p.pct < 0 ? '−' : '') + Math.abs(p.pct).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + '%');
      }
      svgEl(svg, 'circle', { cx: q[0], cy: q[1], r: 4.5, fill: 'var(--series-1)', stroke: '#1B2430', 'stroke-width': 2 });
      // vùng bấm lớn hơn điểm
      var hit = svgEl(svg, 'circle', { cx: q[0], cy: q[1], r: 16, fill: 'transparent', style: 'cursor:pointer' });
      hit.addEventListener('click', function () {
        tip.textContent = window.Format.monthLabel(p.month_id) + ': ' + window.Format.vnd(p.value) + (p.pct !== null ? ' (' + fmtPct(p.pct) + ')' : '');
      });
    });
    tip.textContent = 'Bấm vào điểm để xem số.';
  }

  function drawSavingsChart(svg, pts, W, H, tip) {
    var L = 36, R = W - 4, T = 20, B = H - 24;
    var sc = niceScale(0, Math.max.apply(null, pts.map(function (p) { return p.total; })), 3);
    sc.lo = 0;
    function Y(v) { return B - (B - T) * (v - sc.lo) / (sc.hi - sc.lo); }
    sc.ticks.forEach(function (t) {
      if (t < 0) return;
      svgEl(svg, 'line', { x1: L, x2: W, y1: Y(t), y2: Y(t), stroke: 'var(--chart-grid)' });
      svgEl(svg, 'text', { x: 0, y: Y(t) + 4 }, tr(t));
    });
    var cw = (R - L) / pts.length, bw = Math.min(28, cw * 0.6);
    pts.forEach(function (p, i) {
      var x = L + i * cw + (cw - bw) / 2, y = Y(p.total), h = B - y, r = Math.min(4, h, bw / 2);
      var d = 'M' + x + ',' + B + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y + 'H' + (x + bw - r) +
        'Q' + (x + bw) + ',' + y + ' ' + (x + bw) + ',' + (y + r) + 'V' + B + 'Z';
      svgEl(svg, 'path', { d: d, fill: 'var(--series-3)' });
      svgEl(svg, 'text', { x: x + bw / 2, y: H - 6, 'text-anchor': 'middle' }, shortMonth(p.month_id));
      if (i === 0 || i === pts.length - 1) svgEl(svg, 'text', { x: x + bw / 2, y: y - 6, 'text-anchor': 'middle', 'class': 'v' }, tr(p.total));
      var hit = svgEl(svg, 'rect', { x: L + i * cw, y: T, width: cw, height: B - T, fill: 'transparent', style: 'cursor:pointer' });
      hit.addEventListener('click', function () {
        tip.textContent = window.Format.monthLabel(p.month_id) + ': ' + window.Format.vnd(p.total) + (p.added ? ' (+' + window.Format.vnd(p.added) + ' trong tháng)' : '');
      });
    });
    tip.textContent = 'Bấm vào cột để xem số.';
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
