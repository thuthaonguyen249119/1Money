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
    default:
      return { ok: false, error: { code: 'UNKNOWN_ACTION', message: 'Action không hợp lệ.' } };
  }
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

  if (data.id) {
    var found = rows.filter(function (r) { return r.id === data.id; })[0];
    if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy khoản mẫu.' } };
    if (Number(data.version) !== Number(found.version)) {
      return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.' } };
    }
    found.name = nameCheck.value;
    found.updated_at = now;
    found.version = found.version + 1;
    updateRowByIndex_('templates', found._rowIndex, found);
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
  return { ok: true, data: { template: item } };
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

  return {
    ok: true,
    data: {
      month: stripMeta_(month),
      items: items.map(function (it) {
        var obj = stripMeta_(it);
        var suggested = it.template_id && (it.template_id in prevByTpl)
          ? prevByTpl[it.template_id]
          : (it.name in prevByName ? prevByName[it.name] : null);
        obj.prev_amount = suggested;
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

  // Sao chép tên nguồn tiền từ tháng gần nhất trước đó (số tiền để trống)
  var prevMonthId = getPreviousMonthId_(months, ym);
  if (prevMonthId) {
    var prevIncomes = readTable_('month_incomes')
      .filter(function (inc) { return inc.month_id === prevMonthId; })
      .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
    var newIncomes = prevIncomes.map(function (inc, idx) {
      return {
        id: Utilities.getUuid(),
        month_id: ym,
        name: inc.name,
        amount: null,
        sort_order: idx + 1,
        created_at: now,
        updated_at: now,
        version: 1
      };
    });
    appendRows_('month_incomes', newIncomes);
  }

  logAudit_('month_create', 'month', ym, requestId, { items_count: newItems.length });
  return handleMonthGet_({ month_id: ym });
}

function handleIncomeUpsert_(data, requestId) {
  var monthCheck = validateYearMonth_(data.month_id);
  if (!monthCheck.ok) return monthCheck;
  var nameCheck = validateRequiredName_(data.name, 'Tên nguồn tiền');
  if (!nameCheck.ok) return nameCheck;
  var amtCheck = validateAmount_(data.amount);
  if (!amtCheck.ok) return amtCheck;

  var rows = readTable_('month_incomes');
  var now = new Date().toISOString();

  if (data.id) {
    var found = rows.filter(function (r) { return r.id === data.id; })[0];
    if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy nguồn tiền.' } };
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
      version: 1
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
  return handleMonthGet_({ month_id: found.month_id });
}

function handleItemTogglePaid_(data, requestId) {
  var rows = readTable_('month_items');
  var found = rows.filter(function (r) { return r.id === data.id; })[0];
  if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy khoản chi.' } };
  if (Number(data.version) !== Number(found.version)) {
    return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.' } };
  }

  found.is_paid = Boolean(data.is_paid);
  found.updated_at = new Date().toISOString();
  found.version = found.version + 1;
  updateRowByIndex_('month_items', found._rowIndex, found);
  logAudit_('item_toggle_paid', 'month_item', found.id, requestId, { is_paid: found.is_paid });
  return handleMonthGet_({ month_id: found.month_id });
}