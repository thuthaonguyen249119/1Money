function handlePartAAction(action, data, requestId) {
  switch (action) {
    case 'template_list': return handleTemplateList_();
    case 'template_upsert': return handleTemplateUpsert_(data, requestId);
    case 'template_reorder': return handleTemplateReorder_(data, requestId);
    case 'template_hide': return handleTemplateHide_(data, requestId);
    case 'template_delete': return handleTemplateDelete_(data, requestId);
    case 'month_list': return handleMonthList_();
    case 'month_get': return handleMonthGet_(data);
    case 'month_create': return handleMonthCreate_(data, requestId);
    case 'income_upsert': return handleIncomeUpsert_(data, requestId);
    case 'income_delete': return handleIncomeDelete_(data, requestId);
    case 'item_update': return handleItemUpdate_(data, requestId);
    case 'item_toggle_paid': return handleItemTogglePaid_(data, requestId);
    case 'month_delete': return handleMonthDelete_(data, requestId);
    case 'backup_create': return handleBackupCreate_(requestId);
    default:
      return { ok: false, error: { code: 'UNKNOWN_ACTION', message: 'Action không hợp lệ.' } };
  }
}

var CARRY_OVER_NAME = 'Số dư tháng trước';

function normalizeName_(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

// Tháng bị khóa (chỉ xem) khi đã có tháng mới hơn
function isMonthLocked_(monthId, months) {
  return (months || readTable_('months')).some(function (m) { return m.year_month > monthId; });
}

function lockedError_(monthId) {
  return { ok: false, error: { code: 'MONTH_LOCKED', message: 'Tháng ' + monthId + ' đã khóa (đã có tháng mới hơn), không thể chỉnh sửa.' } };
}

// Trả về lỗi nếu tháng không tồn tại hoặc đã khóa; null nếu được phép sửa
function checkMonthEditable_(monthId) {
  var months = readTable_('months');
  if (!months.some(function (m) { return m.id === monthId; })) {
    return { ok: false, error: { code: 'NOT_FOUND', message: 'Tháng chưa được tạo.' } };
  }
  if (isMonthLocked_(monthId, months)) return lockedError_(monthId);
  return null;
}

function stripMeta_(row) {
  var copy = {};
  for (var k in row) {
    if (k !== '_rowIndex') copy[k] = row[k];
  }
  return copy;
}

function handleTemplateList_() {
  var rows = readTable_('templates').sort(function (a, b) {
    return (a.sort_order || 0) - (b.sort_order || 0);
  });
  return { ok: true, data: { templates: rows.map(stripMeta_) } };
}

function handleTemplateUpsert_(data, requestId) {
  var nameCheck = validateRequiredName_(data.name, 'Tên khoản mẫu');
  if (!nameCheck.ok) return nameCheck;

  var rows = readTable_('templates');
  var now = new Date().toISOString();

  var dupKey = normalizeName_(nameCheck.value);
  var dup = rows.filter(function (r) { return r.id !== data.id && normalizeName_(r.name) === dupKey; })[0];
  if (dup) {
    return { ok: false, error: { code: 'DUPLICATE_NAME', message: 'Đã có khoản mẫu "' + dup.name + '".' } };
  }

  if (data.id) {
    var found = rows.filter(function (r) { return r.id === data.id; })[0];
    if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy khoản mẫu.' } };
    if (Number(data.version) !== Number(found.version)) {
      return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.' } };
    }
    var renamedSavings = false;
    if (found.name !== nameCheck.value) {
      // Khoản mẫu gắn sổ tiết kiệm: đổi tên sổ + khoản của tháng đang mở theo (tên khoản chi = tên sổ)
      var syncRes = syncSavingsNameFromTemplate_(found.id, nameCheck.value, requestId);
      if (!syncRes.ok) return syncRes;
      renamedSavings = syncRes.linked;
    }
    found.name = nameCheck.value;
    found.updated_at = now;
    found.version = found.version + 1;
    updateRowByIndex_('templates', found._rowIndex, found);
    if (renamedSavings) renameOpenMonthItems_(found.id, found.name);
    logAudit_('template_update', 'template', found.id, requestId, { name: found.name });
    return { ok: true, data: { template: stripMeta_(found) } };
  }

  var maxOrder = 0;
  for (var i = 0; i < rows.length; i++) {
    if ((rows[i].sort_order || 0) > maxOrder) maxOrder = rows[i].sort_order;
  }
  var item = {
    id: Utilities.getUuid(),
    name: nameCheck.value,
    sort_order: maxOrder + 1,
    is_active: true,
    linked_card_id: '',
    created_at: now,
    updated_at: now,
    version: 1
  };
  appendRows_('templates', [item]);
  logAudit_('template_create', 'template', item.id, requestId, { name: item.name });

  // Thêm ngay khoản này vào tháng đang chọn (nếu tháng còn được sửa)
  var added = addTemplateToMonth_(item, data.month_id, requestId);
  return { ok: true, data: { template: item, added_to_month: added.month_id, add_note: added.note } };
}

function addTemplateToMonth_(tpl, monthIdRaw, requestId) {
  if (!monthIdRaw) return { month_id: null, note: '' };
  var monthCheck = validateYearMonth_(monthIdRaw);
  if (!monthCheck.ok) return { month_id: null, note: '' };
  var monthId = monthCheck.value;
  var blocked = checkMonthEditable_(monthId);
  if (blocked) {
    return { month_id: null, note: blocked.error.code === 'MONTH_LOCKED'
      ? 'Tháng đang chọn đã khóa nên khoản mẫu chỉ áp dụng cho các tháng tạo sau.' : '' };
  }
  var monthItems = readTable_('month_items').filter(function (it) { return it.month_id === monthId; });
  var key = normalizeName_(tpl.name);
  if (monthItems.some(function (it) { return normalizeName_(it.name) === key; })) {
    return { month_id: null, note: 'Tháng đang chọn đã có khoản cùng tên nên không thêm lại.' };
  }
  var maxOrder = 0;
  monthItems.forEach(function (it) { if ((it.sort_order || 0) > maxOrder) maxOrder = it.sort_order; });
  var now = new Date().toISOString();
  var row = {
    id: Utilities.getUuid(), month_id: monthId, template_id: tpl.id, name: tpl.name,
    amount: null, is_paid: false, note: '', sort_order: maxOrder + 1, card_id: '',
    created_at: now, updated_at: now, version: 1
  };
  appendRows_('month_items', [row]);
  logAudit_('item_create_from_template', 'month_item', row.id, requestId, { month_id: monthId, name: row.name });
  return { month_id: monthId, note: '' };
}

function handleTemplateReorder_(data, requestId) {
  var ids = data.ordered_ids;
  if (!Array.isArray(ids) || ids.length === 0) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Thiếu danh sách thứ tự.' } };
  }
  var rows = readTable_('templates');
  var now = new Date().toISOString();
  for (var i = 0; i < ids.length; i++) {
    for (var j = 0; j < rows.length; j++) {
      if (rows[j].id === ids[i]) {
        rows[j].sort_order = i + 1;
        rows[j].updated_at = now;
        rows[j].version = rows[j].version + 1;
        updateRowByIndex_('templates', rows[j]._rowIndex, rows[j]);
      }
    }
  }
  logAudit_('template_reorder', 'template', 'batch', requestId, { count: ids.length });
  return handleTemplateList_();
}

function handleTemplateHide_(data, requestId) {
  var rows = readTable_('templates');
  var found = rows.filter(function (r) { return r.id === data.id; })[0];
  if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy khoản mẫu.' } };
  if (Number(data.version) !== Number(found.version)) {
    return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.' } };
  }
  found.is_active = Boolean(data.is_active);
  found.updated_at = new Date().toISOString();
  found.version = found.version + 1;
  updateRowByIndex_('templates', found._rowIndex, found);
  logAudit_('template_hide', 'template', found.id, requestId, { is_active: found.is_active });
  return { ok: true, data: { template: stripMeta_(found) } };
}

function handleTemplateDelete_(data, requestId) {
  var rows = readTable_('templates');
  var found = rows.filter(function (r) { return r.id === data.id; })[0];
  if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy khoản mẫu.' } };
  if (findActiveSavingsByTemplate_(found.id)) {
    return { ok: false, error: { code: 'SAVINGS_LINKED', message: 'Khoản mẫu này đang gắn sổ tiết kiệm. Hãy tất toán sổ trước khi xóa.' } };
  }
  deleteRowByIndex_('templates', found._rowIndex);
  logAudit_('template_delete', 'template', found.id, requestId, { name: found.name });
  return { ok: true, data: { deleted_id: found.id } };
}

function handleMonthList_() {
  var months = readTable_('months').sort(function (a, b) {
    return b.year_month.localeCompare(a.year_month);
  });
  return { ok: true, data: { months: months.map(stripMeta_) } };
}

function getPreviousMonthId_(allMonths, currentYearMonth) {
  var prev = null;
  for (var i = 0; i < allMonths.length; i++) {
    var ym = allMonths[i].year_month;
    if (ym < currentYearMonth && (!prev || ym > prev)) {
      prev = ym;
    }
  }
  return prev;
}

function handleMonthGet_(data) {
  var monthCheck = validateYearMonth_(data.month_id);
  if (!monthCheck.ok) return monthCheck;
  var monthId = monthCheck.value;

  var months = readTable_('months');
  var month = months.filter(function (m) { return m.id === monthId; })[0];
  if (!month) return { ok: false, error: { code: 'NOT_FOUND', message: 'Tháng chưa được tạo.' } };

  var allItems = readTable_('month_items');
  var items = allItems
    .filter(function (it) { return it.month_id === monthId; })
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });

  var prevMonthId = getPreviousMonthId_(months, monthId);
  var prevByTpl = {};
  var prevByName = {};
  if (prevMonthId) {
    for (var i = 0; i < allItems.length; i++) {
      var pi = allItems[i];
      if (pi.month_id === prevMonthId) {
        if (pi.template_id) prevByTpl[pi.template_id] = pi.amount;
        prevByName[pi.name] = pi.amount;
      }
    }
  }

  var incomes = readTable_('month_incomes')
    .filter(function (inc) { return inc.month_id === monthId; })
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });

  var summary = calculateMonthSummary_(incomes, items);

  var monthObj = stripMeta_(month);
  monthObj.is_locked = isMonthLocked_(monthId, months);
  var savingsMap = activeSavingsByTemplateMap_();

  return {
    ok: true,
    data: {
      month: monthObj,
      items: items.map(function (it) {
        var obj = stripMeta_(it);
        var suggested = it.template_id && (it.template_id in prevByTpl)
          ? prevByTpl[it.template_id]
          : (it.name in prevByName ? prevByName[it.name] : null);
        obj.prev_amount = suggested;
        var sv = it.template_id ? savingsMap[it.template_id] : null;
        obj.savings_link = sv ? { investment_id: sv.id, name: sv.name } : null;
        return obj;
      }),
      incomes: incomes.map(stripMeta_),
      summary: summary
    }
  };
}

function handleMonthCreate_(data, requestId) {
  var monthCheck = validateYearMonth_(data.year_month);
  if (!monthCheck.ok) return monthCheck;
  var ym = monthCheck.value;

  var months = readTable_('months');
  if (months.some(function (m) { return m.id === ym; })) {
    return { ok: false, error: { code: 'MONTH_EXISTS', message: 'Tháng ' + ym + ' đã tồn tại.' } };
  }
  // Chỉ tạo được tháng mới hơn tháng mới nhất (không tạo lại tháng cũ)
  if (months.some(function (m) { return m.year_month > ym; })) {
    return { ok: false, error: { code: 'MONTH_TOO_OLD', message: 'Chỉ tạo được tháng sau tháng mới nhất đang có.' } };
  }

  var now = new Date().toISOString();
  appendRows_('months', [{
    id: ym,
    year_month: ym,
    note: sanitizeText_(data.note, 250),
    created_at: now,
    updated_at: now,
    version: 1
  }]);

  var activeTemplates = readTable_('templates')
    .filter(function (t) { return t.is_active; })
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });

  var newItems = activeTemplates.map(function (t, idx) {
    return {
      id: Utilities.getUuid(),
      month_id: ym,
      template_id: t.id,
      name: t.name,
      amount: null,
      is_paid: false,
      note: '',
      sort_order: idx + 1,
      card_id: '',
      created_at: now,
      updated_at: now,
      version: 1
    };
  });
  appendRows_('month_items', newItems);

  // Tháng trước (tháng mới nhất hiện có) bị khóa từ đây. Chốt số dư của nó = Tổng nguồn tiền − Đã trả
  // và đưa sang thành dòng nguồn tiền "Số dư tháng trước" (có thể âm). Các nguồn khác chỉ chép tên.
  var prevMonthId = getPreviousMonthId_(months, ym);
  var carryAmount = null;
  if (prevMonthId) {
    var allIncomes = readTable_('month_incomes');
    var prevIncomes = allIncomes
      .filter(function (inc) { return inc.month_id === prevMonthId; })
      .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
    var prevItems = readTable_('month_items').filter(function (it) { return it.month_id === prevMonthId; });
    carryAmount = computeCarryOver_(prevIncomes, prevItems);

    var newIncomes = [];
    if (carryAmount !== null) {
      newIncomes.push({
        id: Utilities.getUuid(), month_id: ym, name: CARRY_OVER_NAME, amount: carryAmount,
        sort_order: 1, created_at: now, updated_at: now, version: 1, is_carry_over: true
      });
    }
    prevIncomes.forEach(function (inc) {
      if (inc.is_carry_over) return;
      newIncomes.push({
        id: Utilities.getUuid(), month_id: ym, name: inc.name, amount: null,
        sort_order: newIncomes.length + 1, created_at: now, updated_at: now, version: 1, is_carry_over: false
      });
    });
    appendRows_('month_incomes', newIncomes);
  }

  logAudit_('month_create', 'month', ym, requestId, {
    items_count: newItems.length, carry_from: prevMonthId || '', carry_amount: carryAmount
  });
  return handleMonthGet_({ month_id: ym });
}

function handleIncomeUpsert_(data, requestId) {
  var monthCheck = validateYearMonth_(data.month_id);
  if (!monthCheck.ok) return monthCheck;
  var nameCheck = validateRequiredName_(data.name, 'Tên nguồn tiền');
  if (!nameCheck.ok) return nameCheck;
  var amtCheck = validateAmount_(data.amount);
  if (!amtCheck.ok) return amtCheck;
  var blocked = checkMonthEditable_(monthCheck.value);
  if (blocked) return blocked;

  var rows = readTable_('month_incomes');
  var now = new Date().toISOString();

  if (data.id) {
    var found = rows.filter(function (r) { return r.id === data.id && r.month_id === monthCheck.value; })[0];
    if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy nguồn tiền.' } };
    if (found.is_carry_over) {
      return { ok: false, error: { code: 'CARRY_OVER_READONLY', message: 'Số dư tháng trước được chốt tự động, không sửa được.' } };
    }
    if (Number(data.version) !== Number(found.version)) {
      return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.' } };
    }
    found.name = nameCheck.value;
    found.amount = amtCheck.value;
    found.updated_at = now;
    found.version = found.version + 1;
    updateRowByIndex_('month_incomes', found._rowIndex, found);
    logAudit_('income_update', 'month_income', found.id, requestId, { amount: found.amount });
  } else {
    var monthIncomes = rows.filter(function (r) { return r.month_id === monthCheck.value; });
    var inc = {
      id: Utilities.getUuid(),
      month_id: monthCheck.value,
      name: nameCheck.value,
      amount: amtCheck.value,
      sort_order: monthIncomes.length + 1,
      created_at: now,
      updated_at: now,
      version: 1,
      is_carry_over: false
    };
    appendRows_('month_incomes', [inc]);
    logAudit_('income_create', 'month_income', inc.id, requestId, { name: inc.name, amount: inc.amount });
  }
  return handleMonthGet_({ month_id: monthCheck.value });
}

function handleIncomeDelete_(data, requestId) {
  var rows = readTable_('month_incomes');
  var found = rows.filter(function (r) { return r.id === data.id; })[0];
  if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy nguồn tiền.' } };
  var monthId = found.month_id;
  var blocked = checkMonthEditable_(monthId);
  if (blocked) return blocked;
  if (found.is_carry_over) {
    return { ok: false, error: { code: 'CARRY_OVER_READONLY', message: 'Số dư tháng trước được chốt tự động, không xóa được.' } };
  }
  deleteRowByIndex_('month_incomes', found._rowIndex);
  logAudit_('income_delete', 'month_income', found.id, requestId, { name: found.name });
  return handleMonthGet_({ month_id: monthId });
}

function handleItemUpdate_(data, requestId) {
  var rows = readTable_('month_items');
  var found = rows.filter(function (r) { return r.id === data.id; })[0];
  if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy khoản chi.' } };
  if (Number(data.version) !== Number(found.version)) {
    return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.' } };
  }

  var blocked = checkMonthEditable_(found.month_id);
  if (blocked) return blocked;

  if (data.amount !== undefined && found.card_id) {
    return { ok: false, error: { code: 'CARD_LINKED', message: 'Khoản này lấy số tiền từ thẻ tín dụng, hãy sửa ở mục Thẻ.' } };
  }
  if (data.amount !== undefined) {
    var amtCheck = validateAmount_(data.amount);
    if (!amtCheck.ok) return amtCheck;
    found.amount = amtCheck.value;
  }
  if (data.note !== undefined) {
    found.note = sanitizeText_(data.note, 250);
  }
  if (data.name !== undefined) {
    var nameCheck = validateRequiredName_(data.name, 'Tên khoản');
    if (!nameCheck.ok) return nameCheck;
    found.name = nameCheck.value;
  }

  found.updated_at = new Date().toISOString();
  found.version = found.version + 1;
  updateRowByIndex_('month_items', found._rowIndex, found);
  logAudit_('item_update', 'month_item', found.id, requestId, { amount: found.amount });
  syncSavingsEntry_(found, requestId);
  return handleMonthGet_({ month_id: found.month_id });
}

function handleItemTogglePaid_(data, requestId) {
  var rows = readTable_('month_items');
  var found = rows.filter(function (r) { return r.id === data.id; })[0];
  if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy khoản chi.' } };
  if (Number(data.version) !== Number(found.version)) {
    return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.' } };
  }

  var blocked = checkMonthEditable_(found.month_id);
  if (blocked) return blocked;

  found.is_paid = Boolean(data.is_paid);
  found.updated_at = new Date().toISOString();
  found.version = found.version + 1;
  updateRowByIndex_('month_items', found._rowIndex, found);
  logAudit_('item_toggle_paid', 'month_item', found.id, requestId, { is_paid: found.is_paid });
  syncSavingsEntry_(found, requestId);
  return handleMonthGet_({ month_id: found.month_id });
}

// Xóa hẳn 1 tháng và toàn bộ dữ liệu của tháng đó (khoản chi, nguồn tiền, kỳ thẻ, dòng chi tiết thẻ).
// Yêu cầu gửi kèm confirm = month_id để tránh xóa nhầm.
function handleMonthDelete_(data, requestId) {
  var monthCheck = validateYearMonth_(data.month_id);
  if (!monthCheck.ok) return monthCheck;
  var monthId = monthCheck.value;
  if (data.confirm !== monthId) {
    return { ok: false, error: { code: 'CONFIRM_REQUIRED', message: 'Thiếu xác nhận xóa tháng.' } };
  }
  var months = readTable_('months');
  var month = months.filter(function (m) { return m.id === monthId; })[0];
  if (!month) return { ok: false, error: { code: 'NOT_FOUND', message: 'Tháng không tồn tại.' } };

  var periodIds = {};
  readTable_('card_periods').forEach(function (p) { if (p.month_id === monthId) periodIds[p.id] = true; });

  var counts = {
    card_transactions: deleteRowsWhere_('card_transactions', function (t) { return periodIds[t.period_id]; }),
    card_periods: deleteRowsWhere_('card_periods', function (p) { return p.month_id === monthId; }),
    month_items: deleteRowsWhere_('month_items', function (it) { return it.month_id === monthId; }),
    month_incomes: deleteRowsWhere_('month_incomes', function (inc) { return inc.month_id === monthId; }),
    // Giá trị quỹ của tháng bị xóa theo tháng; lịch sử cộng dồn sổ tiết kiệm (savings_entries) được GIỮ
    fund_values: deleteRowsWhere_('fund_values', function (v) { return v.month_id === monthId; })
  };
  deleteRowByIndex_('months', month._rowIndex);
  logAudit_('month_delete', 'month', monthId, requestId, counts);
  return handleMonthList_();
}
