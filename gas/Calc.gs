function calculateMonthSummary_(incomes, items) {
  var hasAnyIncomeValue = false;
  var totalIncome = 0;

  for (var i = 0; i < incomes.length; i++) {
    if (incomes[i].amount !== null) {
      hasAnyIncomeValue = true;
      totalIncome += incomes[i].amount;
    }
  }

  var effectiveIncome = hasAnyIncomeValue ? totalIncome : null;
  var paidTotal = 0;
  var unpaidTotal = 0;
  var missingAmountCount = 0;
  var paidMissingAmountCount = 0;

  for (var j = 0; j < items.length; j++) {
    var item = items[j];
    if (item.amount === null) {
      missingAmountCount++;
      if (item.is_paid) {
        paidMissingAmountCount++;
      }
    } else {
      if (item.is_paid) {
        paidTotal += item.amount;
      } else {
        unpaidTotal += item.amount;
      }
    }
  }

  var currentBalance = effectiveIncome === null ? null : (effectiveIncome - paidTotal);
  var projectedRemaining = currentBalance === null ? null : (currentBalance - unpaidTotal);

  return {
    total_income: effectiveIncome,
    paid_total: paidTotal,
    current_balance: currentBalance,
    unpaid_total: unpaidTotal,
    projected_remaining: projectedRemaining,
    missing_amount_count: missingAmountCount,
    paid_missing_amount_count: paidMissingAmountCount,
    no_income_warning: effectiveIncome === null,
    is_negative_balance: currentBalance !== null && currentBalance < 0,
    is_negative_projected: projectedRemaining !== null && projectedRemaining < 0
  };
}

// Số dư chuyển sang tháng sau = Tổng nguồn tiền − Đã trả (có thể âm).
// Trả về null khi tháng trước chưa có nguồn tiền nào được nhập số và chưa trả khoản nào (không tạo dòng chuyển).
function computeCarryOver_(incomes, items) {
  var s = calculateMonthSummary_(incomes, items);
  if (s.total_income === null && s.paid_total === 0) return null;
  return (s.total_income || 0) - s.paid_total;
}


// ===== TỔNG KẾT =====

// Cộng/trừ tháng cho chuỗi 'YYYY-MM'
function shiftMonth_(ym, delta) {
  var y = Number(ym.slice(0, 4));
  var m = Number(ym.slice(5, 7)) - 1 + delta;
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  return y + '-' + (m + 1 < 10 ? '0' : '') + (m + 1);
}

// So sánh chi tiêu 2 tháng: CHỈ tính khoản đã tick và có số tiền.
// Ghép theo khoản mẫu (template_id), không có thì theo tên. Sắp theo số tháng này giảm dần.
function computeExpenseComparison_(thisItems, prevItems) {
  function keyOf(it) {
    return it.template_id ? 'tpl:' + it.template_id : 'name:' + String(it.name || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }
  var rows = {};
  var order = [];
  function add(items, field) {
    items.forEach(function (it) {
      if (!it.is_paid || it.amount === null || it.amount === undefined) return;
      var k = keyOf(it);
      if (!rows[k]) { rows[k] = { name: it.name, this_amount: 0, prev_amount: 0, in_this: false, in_prev: false }; order.push(k); }
      rows[k][field] += it.amount;
      if (field === 'this_amount') { rows[k].in_this = true; rows[k].name = it.name; } else { rows[k].in_prev = true; }
    });
  }
  add(thisItems, 'this_amount');
  add(prevItems, 'prev_amount');
  var list = order.map(function (k) {
    var r = rows[k];
    return { name: r.name, this_amount: r.this_amount, prev_amount: r.in_prev ? r.prev_amount : null, diff: r.this_amount - r.prev_amount };
  });
  list.sort(function (a, b) { return (b.this_amount - a.this_amount) || ((b.prev_amount || 0) - (a.prev_amount || 0)); });
  var totalThis = 0, totalPrev = 0;
  list.forEach(function (r) { totalThis += r.this_amount; totalPrev += r.prev_amount || 0; });
  return { rows: list, total_this: totalThis, total_prev: totalPrev, total_diff: totalThis - totalPrev };
}

// Chuỗi giá trị quỹ trong khoảng (endMonth - range .. endMonth). % so với giá trị gần nhất trước đó (kể cả ngoài khoảng).
function buildFundSeries_(values, fundId, endMonth, range) {
  var start = shiftMonth_(endMonth, -range);
  var all = values
    .filter(function (v) { return v.investment_id === fundId && v.value !== null && v.month_id <= endMonth; })
    .sort(function (a, b) { return a.month_id.localeCompare(b.month_id); });
  var points = [];
  for (var i = 0; i < all.length; i++) {
    if (all[i].month_id < start) continue;
    var prev = i > 0 ? all[i - 1].value : null;
    points.push({ month_id: all[i].month_id, value: all[i].value, pct: computePct_(all[i].value, prev) });
  }
  var change = null;
  if (points.length >= 2) {
    var first = points[0].value, last = points[points.length - 1].value;
    change = { from_month: points[0].month_id, to_month: points[points.length - 1].month_id, from: first, to: last, pct: computePct_(last, first) };
  }
  return { points: points, change: change };
}

// Số cộng dồn của sổ vào cuối mỗi tháng trong khoảng. monthIds: các tháng hiện có (để hiện cả tháng chưa cộng).
// Lịch sử cộng dồn không mất khi xóa tháng nên các tháng có entry vẫn được hiện.
function buildSavingsSeries_(inv, entries, monthIds, endMonth, range) {
  var start = shiftMonth_(endMonth, -range);
  var mine = entries.filter(function (e) { return e.investment_id === inv.id && e.amount !== null; });
  var created = String(inv.created_at || '').slice(0, 7);
  var set = {};
  monthIds.forEach(function (m) { if (m >= start && m <= endMonth && (!created || m >= created)) set[m] = true; });
  mine.forEach(function (e) { if (e.month_id >= start && e.month_id <= endMonth) set[e.month_id] = true; });
  return Object.keys(set).sort().map(function (m) {
    var total = inv.opening_balance || 0;
    var added = 0;
    mine.forEach(function (e) {
      if (e.month_id <= m) total += e.amount;
      if (e.month_id === m) added += e.amount;
    });
    return { month_id: m, total: total, added: added };
  });
}
