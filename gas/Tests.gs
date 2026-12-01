function runPartATests() {
  var incomes = [
    { name: 'Nguồn 1', amount: 10000000 },
    { name: 'Nguồn 2', amount: 2000000 }
  ];
  var items = [
    { name: 'K1', amount: 1000000, is_paid: false },
    { name: 'Thẻ A', amount: 500000, is_paid: false },
    { name: 'Thẻ B', amount: 700000, is_paid: false },
    { name: 'K2', amount: 0, is_paid: false },
    { name: 'K3', amount: null, is_paid: false }
  ];

  // 1. Chưa tick
  var s1 = calculateMonthSummary_(incomes, items);
  assertEq_(s1.current_balance, 12000000, 'Chưa tick: số dư 12tr');
  assertEq_(s1.unpaid_total, 2200000, 'Chưa tick: còn phải trả 2.2tr');
  assertEq_(s1.projected_remaining, 9800000, 'Chưa tick: dự kiến 9.8tr');
  assertEq_(s1.missing_amount_count, 1, 'Chưa tick: thiếu 1 khoản');

  // 2. Tick Thẻ A
  items[1].is_paid = true;
  var s2 = calculateMonthSummary_(incomes, items);
  assertEq_(s2.paid_total, 500000, 'Tick Thẻ A: đã trả 500k');
  assertEq_(s2.current_balance, 11500000, 'Tick Thẻ A: số dư 11.5tr');
  assertEq_(s2.unpaid_total, 1700000, 'Tick Thẻ A: còn phải trả 1.7tr');

  // 3. Tick thêm Thẻ B
  items[2].is_paid = true;
  var s3 = calculateMonthSummary_(incomes, items);
  assertEq_(s3.paid_total, 1200000, 'Tick Thẻ B: đã trả 1.2tr');
  assertEq_(s3.current_balance, 10800000, 'Tick Thẻ B: số dư 10.8tr');
  assertEq_(s3.projected_remaining, 9800000, 'Tick Thẻ B: dự kiến vẫn 9.8tr');

  // 4. Bỏ tick Thẻ A
  items[1].is_paid = false;
  var s4 = calculateMonthSummary_(incomes, items);
  assertEq_(s4.current_balance, 11300000, 'Bỏ tick Thẻ A: số dư 11.3tr');

  // 5. Tick K3 khi trống
  items[4].is_paid = true;
  var s5 = calculateMonthSummary_(incomes, items);
  assertEq_(s5.current_balance, 11300000, 'Tick K3 trống: số dư không đổi');
  assertEq_(s5.paid_missing_amount_count, 1, 'Tick K3 trống: có cảnh báo thiếu số tiền');

  // 6. Chống công thức Sheet
  assertEq_(safeSheetText_('=SUM(1,2)'), "'=SUM(1,2)", 'Chặn dấu =');

  Logger.log('TAT CA TEST PHAN A DEU DAT!');
}

function assertEq_(actual, expected, label) {
  if (actual !== expected) {
    throw new Error('FAIL [' + label + ']: mong đợi ' + expected + ' nhưng ra ' + actual);
  }
}



// Test B

function runPartBTests() {
  // Kiểm tra chi tiết rỗng = null ("Chưa nhập"), không phải 0
  assertEq_(computeDetailTotal_([]), null, 'Chi tiết rỗng phải là null');

  // Kiểm tra Thẻ A: 200.000 + 300.000 = 500.000
  var detailSum = computeDetailTotal_([
    { amount: 200000 },
    { amount: 300000 }
  ]);
  assertEq_(detailSum, 500000, 'Tổng chi tiết Thẻ A = 500.000');

  // Kiểm tra tổng tháng không cộng trùng dòng chi tiết
  var incomes = [{ name: 'N1', amount: 10000000 }, { name: 'N2', amount: 2000000 }];
  var items = [
    { name: 'K1', amount: 1000000, is_paid: false },
    { name: 'Thẻ A', amount: detailSum, is_paid: true },
    { name: 'Thẻ B', amount: 700000, is_paid: true },
    { name: 'K2', amount: 0, is_paid: false },
    { name: 'K3', amount: null, is_paid: false }
  ];
  var s = calculateMonthSummary_(incomes, items);
  assertEq_(s.paid_total, 1200000, 'Đã trả Thẻ A + Thẻ B = 1.200.000');
  assertEq_(s.current_balance, 10800000, 'Số dư = 10.800.000');
  assertEq_(s.projected_remaining, 9800000, 'Dự kiến còn lại = 9.800.000');

  Logger.log('TAT CA TEST PHAN B DEU DAT!');
}


// Test chuyển số dư sang tháng sau
function runCarryOverTests() {
  // Chưa nhập nguồn tiền, chưa trả gì -> không tạo dòng chuyển
  assertEq_(computeCarryOver_([{ amount: null }], [{ amount: 500000, is_paid: false }]), null, 'Không có dữ liệu -> null');

  // 12tr nguồn tiền, đã trả 1.2tr, còn 1 khoản chưa tick 1tr -> chuyển 10.8tr (khoản chưa tick không bị trừ)
  var incomes = [{ amount: 10000000 }, { amount: 2000000 }];
  var items = [
    { amount: 500000, is_paid: true },
    { amount: 700000, is_paid: true },
    { amount: 1000000, is_paid: false },
    { amount: null, is_paid: true }
  ];
  assertEq_(computeCarryOver_(incomes, items), 10800000, 'Chuyển = Tổng nguồn − Đã trả');

  // Tiêu quá nguồn tiền -> chuyển số âm
  assertEq_(computeCarryOver_([{ amount: 1000000 }], [{ amount: 1500000, is_paid: true }]), -500000, 'Số dư âm vẫn chuyển');

  // Chưa nhập nguồn tiền nhưng đã trả -> chuyển số âm
  assertEq_(computeCarryOver_([], [{ amount: 300000, is_paid: true }]), -300000, 'Không có nguồn, đã trả 300k -> -300k');

  // Dòng "Số dư tháng trước" (có thể âm) được cộng vào tổng nguồn tiền tháng mới
  var s = calculateMonthSummary_([{ amount: -500000 }, { amount: 10000000 }], [{ amount: 1000000, is_paid: true }]);
  assertEq_(s.total_income, 9500000, 'Tổng nguồn tháng mới tính cả số dư âm');
  assertEq_(s.current_balance, 8500000, 'Số dư hiện tại tháng mới');

  Logger.log('TAT CA TEST CHUYEN SO DU DEU DAT!');
}


// Test phần Đầu tư (hàm thuần, không đụng Sheets)
function runInvestmentTests() {
  // % quỹ so với tháng trước
  assertEq_(computePct_(45200000, 41900000), 7.88, '% tăng 7,88');
  assertEq_(computePct_(18700000, 18850000), -0.8, '% giảm -0,8');
  assertEq_(computePct_(1000, null), null, 'Không có tháng trước -> null');
  assertEq_(computePct_(1000, 0), null, 'Tháng trước = 0 -> null');

  // Tháng trước gần nhất còn dữ liệu (tháng 10 đã xóa -> lấy tháng 9)
  var values = [
    { investment_id: 'f1', month_id: '2026-09', value: 38000000 },
    { investment_id: 'f1', month_id: '2026-12', value: 45200000 },
    { investment_id: 'f2', month_id: '2026-11', value: 1 }
  ];
  assertEq_(previousFundValue_('f1', '2026-12', values).month_id, '2026-09', 'Tháng trước gần nhất còn dữ liệu');
  assertEq_(previousFundValue_('f1', '2026-09', values), null, 'Không có tháng trước');

  // Sổ tiết kiệm: số dư ban đầu + các tháng (kể cả tháng đã xóa)
  var inv = { id: 's1', opening_balance: 14000000 };
  var entries = [
    { investment_id: 's1', month_id: '2026-10', amount: 2000000 },
    { investment_id: 's1', month_id: '2026-11', amount: 2500000 },
    { investment_id: 's2', month_id: '2026-11', amount: 9 }
  ];
  assertEq_(computeSavingsTotal_(inv, entries), 18500000, 'Cộng dồn sổ = 14 + 2 + 2,5');
  assertEq_(computeSavingsTotal_({ id: 's3', opening_balance: null }, []), 0, 'Sổ mới, không số dư ban đầu');

  Logger.log('TAT CA TEST DAU TU DEU DAT!');
}
