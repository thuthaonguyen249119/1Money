(function () {
  var state = {
    incomes: [
      { id: 'inc1', name: 'Lương chính', amount: 10000000 },
      { id: 'inc2', name: 'Thưởng / phụ', amount: 2000000 }
    ],
    items: [
      { id: 'i1', name: 'K1 - Tiền nhà', amount: 1000000, is_paid: false, note: '' },
      { id: 'i2', name: 'Thẻ A (HSBC)', amount: 500000, is_paid: false, note: '' },
      { id: 'i3', name: 'Thẻ B (VIB)', amount: 700000, is_paid: false, note: '' },
      { id: 'i4', name: 'K2 - Quỹ dự phòng', amount: 0, is_paid: false, note: 'Tháng này 0đ' },
      { id: 'i5', name: 'K3 - Điện nước', amount: null, is_paid: false, note: '' }
    ]
  };

  function calc() {
    var totalIncome = 0;
    state.incomes.forEach(function (inc) {
      if (inc.amount !== null) totalIncome += inc.amount;
    });

    var paid = 0;
    var unpaid = 0;
    var missingCount = 0;
    var paidMissingCount = 0;

    state.items.forEach(function (it) {
      if (it.amount === null) {
        missingCount++;
        if (it.is_paid) paidMissingCount++;
      } else {
        if (it.is_paid) paid += it.amount;
        else unpaid += it.amount;
      }
    });

    var balance = totalIncome - paid;
    var projected = balance - unpaid;
    return {
      balance: balance,
      paid: paid,
      unpaid: unpaid,
      projected: projected,
      missingCount: missingCount,
      paidMissingCount: paidMissingCount
    };
  }

  function render() {
    var s = calc();
    var balEl = document.getElementById('balance-val');
    balEl.textContent = window.Format.vnd(s.balance);
    balEl.classList.toggle('is-negative', s.balance < 0);

    document.getElementById('paid-val').textContent = window.Format.vnd(s.paid);
    document.getElementById('unpaid-val').textContent = window.Format.vnd(s.unpaid);

    var projEl = document.getElementById('projected-val');
    projEl.textContent = window.Format.vnd(s.projected);
    projEl.className = 'metric-val ' + (s.projected < 0 ? 'negative' : 'success');

    // Cảnh báo
    var alertsEl = document.getElementById('alerts-box');
    alertsEl.textContent = '';

    if (s.balance < 0) {
      addAlert(alertsEl, 'danger', '⚠️ Số dư hiện tại đang âm ' + window.Format.vnd(s.balance));
    }
    if (s.paidMissingCount > 0) {
      addAlert(alertsEl, 'warn', '⚠️ Có ' + s.paidMissingCount + ' khoản đã tick nhưng thiếu số tiền (chưa trừ vào số dư).');
    }
    if (s.missingCount > 0) {
      addAlert(alertsEl, 'warn', 'ℹ️ Tổng còn thiếu ' + s.missingCount + ' khoản chưa nhập số tiền.');
    }

    // Danh sách khoản
    var listEl = document.getElementById('expense-list');
    listEl.textContent = '';

    var doneCount = state.items.filter(function (x) { return x.is_paid; }).length;
    document.getElementById('list-count').textContent = doneCount + '/' + state.items.length + ' đã trả';

    state.items.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'expense-row' + (item.is_paid ? ' is-paid' : '');

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tick-btn';
      btn.setAttribute('aria-pressed', item.is_paid ? 'true' : 'false');
      btn.setAttribute('aria-label', 'Đánh dấu đã trả ' + item.name);
      btn.textContent = item.is_paid ? '✓' : '';
      btn.addEventListener('click', function () {
        item.is_paid = !item.is_paid;
        render();
      });

      var main = document.createElement('div');
      main.className = 'row-main';

      var nameEl = document.createElement('div');
      nameEl.className = 'row-name';
      nameEl.textContent = item.name;
      main.appendChild(nameEl);

      if (item.is_paid && item.amount === null) {
        var warnSub = document.createElement('div');
        warnSub.className = 'row-sub warn-text';
        warnSub.textContent = 'Đã tick, thiếu số tiền';
        main.appendChild(warnSub);
      } else if (item.note) {
        var noteSub = document.createElement('div');
        noteSub.className = 'row-sub';
        noteSub.textContent = item.note;
        main.appendChild(noteSub);
      }

      var amtEl = document.createElement('div');
      amtEl.className = 'row-amount' + (item.amount === null ? ' is-empty' : '');
      amtEl.textContent = window.Format.vnd(item.amount);

      row.appendChild(btn);
      row.appendChild(main);
      row.appendChild(amtEl);
      listEl.appendChild(row);
    });
  }

  function addAlert(container, type, text) {
    var div = document.createElement('div');
    div.className = 'alert-pill ' + type;
    div.textContent = text;
    container.appendChild(div);
  }

  render();
})();