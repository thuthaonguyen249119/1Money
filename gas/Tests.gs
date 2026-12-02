// Chạy runTests() trong Apps Script Editor. Chỉ tính trên dữ liệu giả trong bộ nhớ, không đụng Sheet.
function runTests() {
  function eq(a, b, label) { if (a !== b) throw new Error(label + ': mong đợi ' + b + ', nhận ' + a); }
  function month(id) { return { id: id, status: 'open', new_income: 1000, note: '', ccq_value: null, card_paid: false, ccq_paid: false, version: 1 }; }
  var db = {
    months: [month('2026-12'), month('2027-01')], templates: [], cards: [{ id: 'x', name: 'X', note_limit: '', is_active: true, version: 1 }],
    expenses: [
      { id: 'a', month: '2026-12', template_id: '', name: 'A', type: 'fixed', amount: 300, is_paid: true, sort_order: 1, version: 1 },
      { id: 'b', month: '2026-12', template_id: '', name: 'B', type: 'variable', amount: null, is_paid: false, sort_order: 2, version: 1 }
    ],
    card_tx: [{ id: 'c', date: '2026-12-05', card_id: 'x', description: '', amount: 200, version: 1 }],
    inv_cats: [{ id: 'k', name: 'K', version: 1 }], inv_items: [{ id: 'i', cat_id: 'k', name: 'I', version: 1 }],
    inv_dep: [], links: []
  };
  var m = computeMonths_(db);
  eq(m[0].paid, 300, 'Đã trả');
  eq(m[0].unpaid, 200, 'Còn phải trả');
  eq(m[0].current_balance, 700, 'Số dư hiện tại');
  eq(m[0].projected_balance, 500, 'Dự kiến còn');
  eq(m[1].prev_balance, 700, 'Chuyển số dư');
  eq(m[1].total_income, 1700, 'Tổng nguồn');
  eq(prevMonthId_('2027-01'), '2026-12', 'Tháng trước');
  console.log('runTests: ĐẠT');
}
