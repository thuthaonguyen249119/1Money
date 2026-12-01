// ===== TỔNG KẾT =====
// summary_get: so sánh chi tiêu (khoản đã tick) tháng đang chọn với tháng liền trước còn dữ liệu,
// và chuỗi số liệu đầu tư trong 1 / 3 / 6 tháng (biểu đồ chỉ có các tháng còn lại, trừ lịch sử cộng dồn sổ).

function handleSummaryAction(action, data) {
  if (action === 'summary_get') return handleSummaryGet_(data);
  return { ok: false, error: { code: 'UNKNOWN_ACTION', message: 'Action không hợp lệ.' } };
}

function handleSummaryGet_(data) {
  var months = readTable_('months');
  var monthId = data.month_id ? String(data.month_id) : latestMonthId_(months);
  if (!monthId || !months.some(function (m) { return m.id === monthId; })) {
    return { ok: true, data: { month_id: monthId || '', month_exists: false, range: 0, expenses: null, investments: [] } };
  }
  var range = [1, 3, 6].indexOf(Number(data.range)) !== -1 ? Number(data.range) : 6;

  // --- Chi tiêu ---
  var prevMonthId = getPreviousMonthId_(months, monthId);
  var allItems = readTable_('month_items');
  var thisItems = allItems.filter(function (it) { return it.month_id === monthId; });
  var prevItems = prevMonthId ? allItems.filter(function (it) { return it.month_id === prevMonthId; }) : [];
  var expenses = computeExpenseComparison_(thisItems, prevItems);
  expenses.prev_month = prevMonthId || '';
  expenses.prev_is_adjacent = prevMonthId ? prevMonthId === shiftMonth_(monthId, -1) : false;

  // --- Đầu tư ---
  var monthIds = months.map(function (m) { return m.id; });
  var values = readTable_('fund_values');
  var entries = readTable_('savings_entries');
  var investments = readTable_('investments')
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); })
    .map(function (inv) {
      var obj = { id: inv.id, kind: inv.kind, name: inv.name, status: inv.status };
      if (inv.kind === 'fund') {
        var fs = buildFundSeries_(values, inv.id, monthId, range);
        obj.points = fs.points;
        obj.change = fs.change;
      } else {
        obj.points = buildSavingsSeries_(inv, entries, monthIds, monthId, range);
      }
      return obj;
    })
    .filter(function (o) { return o.status === 'active' || o.points.length > 0; });

  return {
    ok: true,
    data: { month_id: monthId, month_exists: true, range: range, expenses: expenses, investments: investments }
  };
}
