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