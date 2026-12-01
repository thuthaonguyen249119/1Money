function handlePartBAction(action, data, requestId) {
  switch (action) {
    case 'card_list': return handleCardList_();
    case 'card_upsert': return handleCardUpsert_(data, requestId);
    case 'card_hide': return handleCardHide_(data, requestId);
    case 'card_delete': return handleCardDelete_(data, requestId);
    case 'card_period_get': return handleCardPeriodGet_(data);
    case 'card_link_item': return handleCardLinkItem_(data, requestId);
    case 'card_period_switch_mode': return handleCardPeriodSwitchMode_(data, requestId);
    case 'card_period_set_total': return handleCardPeriodSetTotal_(data, requestId);
    case 'card_tx_upsert': return handleCardTxUpsert_(data, requestId);
    case 'card_tx_delete': return handleCardTxDelete_(data, requestId);
    case 'card_unlink_item': return handleCardUnlinkItem_(data, requestId);
    default:
      return { ok: false, error: { code: 'UNKNOWN_ACTION', message: 'Action không hợp lệ.' } };
  }
}

function validateOptionalDay_(val, label) {
  if (val === null || val === undefined || val === '') return { ok: true, value: null };
  var n = Number(val);
  if (!isFinite(n) || Math.floor(n) !== n || n < 1 || n > 31) {
    return { ok: false, error: { code: 'INVALID_DAY', message: label + ' phải từ 1 đến 31.' } };
  }
  return { ok: true, value: n };
}

function handleCardList_() {
  var cards = readTable_('cards');
  var periods = readTable_('card_periods');
  var usedMap = {};
  for (var i = 0; i < periods.length; i++) {
    usedMap[periods[i].card_id] = true;
  }
  return {
    ok: true,
    data: {
      cards: cards.map(function (c) {
        var obj = stripMeta_(c);
        obj.has_history = Boolean(usedMap[c.id]);
        return obj;
      })
    }
  };
}

function handleCardUpsert_(data, requestId) {
  var nameCheck = validateRequiredName_(data.name, 'Tên thẻ');
  if (!nameCheck.ok) return nameCheck;
  var stmtCheck = validateOptionalDay_(data.statement_day, 'Ngày chốt sao kê');
  if (!stmtCheck.ok) return stmtCheck;
  var dueCheck = validateOptionalDay_(data.due_day, 'Ngày đến hạn');
  if (!dueCheck.ok) return dueCheck;

  var rows = readTable_('cards');
  var now = new Date().toISOString();

  if (data.id) {
    var found = rows.filter(function (r) { return r.id === data.id; })[0];
    if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy thẻ.' } };
    if (Number(data.version) !== Number(found.version)) {
      return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.' } };
    }
    found.name = nameCheck.value;
    found.statement_day = stmtCheck.value;
    found.due_day = dueCheck.value;
    found.note = sanitizeText_(data.note, 250);
    found.updated_at = now;
    found.version = found.version + 1;
    updateRowByIndex_('cards', found._rowIndex, found);
    logAudit_('card_update', 'card', found.id, requestId, { name: found.name });
    return { ok: true, data: { card: stripMeta_(found) } };
  }

  var card = {
    id: Utilities.getUuid(),
    name: nameCheck.value,
    statement_day: stmtCheck.value,
    due_day: dueCheck.value,
    note: sanitizeText_(data.note, 250),
    is_active: true,
    created_at: now,
    updated_at: now,
    version: 1
  };
  appendRows_('cards', [card]);
  logAudit_('card_create', 'card', card.id, requestId, { name: card.name });
  return { ok: true, data: { card: card } };
}

function handleCardHide_(data, requestId) {
  var rows = readTable_('cards');
  var found = rows.filter(function (r) { return r.id === data.id; })[0];
  if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy thẻ.' } };
  if (Number(data.version) !== Number(found.version)) {
    return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác.' } };
  }
  found.is_active = Boolean(data.is_active);
  found.updated_at = new Date().toISOString();
  found.version = found.version + 1;
  updateRowByIndex_('cards', found._rowIndex, found);
  logAudit_('card_hide', 'card', found.id, requestId, { is_active: found.is_active });
  return { ok: true, data: { card: stripMeta_(found) } };
}

function handleCardDelete_(data, requestId) {
  var cards = readTable_('cards');
  var found = cards.filter(function (r) { return r.id === data.id; })[0];
  if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy thẻ.' } };

  var periods = readTable_('card_periods');
  var hasHistory = periods.some(function (p) { return p.card_id === found.id; });
  if (hasHistory) {
    return { ok: false, error: { code: 'CARD_HAS_HISTORY', message: 'Thẻ đã có dữ liệu lịch sử, chỉ có thể ngừng sử dụng (ẩn).' } };
  }

  deleteRowByIndex_('cards', found._rowIndex);
  logAudit_('card_delete', 'card', found.id, requestId, { name: found.name });
  return { ok: true, data: { deleted_id: found.id } };
}

function computeDetailTotal_(txs) {
  if (!txs || txs.length === 0) return null;
  var sum = 0;
  for (var i = 0; i < txs.length; i++) {
    sum += Number(txs[i].amount || 0);
  }
  return sum;
}

function syncCardPeriodToMonthItem_(periodId) {
  var periods = readTable_('card_periods');
  var period = periods.filter(function (p) { return p.id === periodId; })[0];
  if (!period) return null;

  var txs = readTable_('card_transactions').filter(function (t) { return t.period_id === period.id; });
  var detailTotal = computeDetailTotal_(txs);
  var effectiveAmount = period.mode === 'detail' ? detailTotal : period.manual_total;

  var items = readTable_('month_items');
  var item = items.filter(function (it) { return it.id === period.month_item_id; })[0];
  if (item) {
    item.amount = effectiveAmount;
    item.card_id = period.card_id;
    item.updated_at = new Date().toISOString();
    item.version = item.version + 1;
    updateRowByIndex_('month_items', item._rowIndex, item);
  }
  return { period: period, txs: txs, detail_total: detailTotal, effective_amount: effectiveAmount };
}

function handleCardPeriodGet_(data) {
  var monthCheck = validateYearMonth_(data.month_id);
  if (!monthCheck.ok) return monthCheck;
  var cardId = sanitizeText_(data.card_id, 64);

  var cards = readTable_('cards');
  var card = cards.filter(function (c) { return c.id === cardId; })[0];
  if (!card) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy thẻ.' } };

  var monthItems = readTable_('month_items').filter(function (it) { return it.month_id === monthCheck.value; });
  var periods = readTable_('card_periods');
  var period = periods.filter(function (p) {
    return p.month_id === monthCheck.value && p.card_id === cardId;
  })[0];

  var savingsMap = activeSavingsByTemplateMap_();
  var unlinkedItems = monthItems
    .filter(function (it) { return !it.card_id && !(it.template_id && savingsMap[it.template_id]); })
    .map(stripMeta_);

  if (!period) {
    return {
      ok: true,
      data: {
        card: stripMeta_(card),
        month_id: monthCheck.value,
        is_locked: isMonthLocked_(monthCheck.value),
        period: null,
        linked_item: null,
        transactions: [],
        detail_total: null,
        unlinked_items: unlinkedItems
      }
    };
  }

  var txs = readTable_('card_transactions')
    .filter(function (t) { return t.period_id === period.id; })
    .map(stripMeta_);
  var linkedItem = monthItems.filter(function (it) { return it.id === period.month_item_id; })[0];

  return {
    ok: true,
    data: {
      card: stripMeta_(card),
      month_id: monthCheck.value,
      is_locked: isMonthLocked_(monthCheck.value),
      period: stripMeta_(period),
      linked_item: linkedItem ? stripMeta_(linkedItem) : null,
      transactions: txs,
      detail_total: computeDetailTotal_(txs),
      unlinked_items: unlinkedItems
    }
  };
}

function handleCardLinkItem_(data, requestId) {
  var monthCheck = validateYearMonth_(data.month_id);
  if (!monthCheck.ok) return monthCheck;
  var monthId = monthCheck.value;
  var cardId = sanitizeText_(data.card_id, 64);

  var cards = readTable_('cards');
  var card = cards.filter(function (c) { return c.id === cardId; })[0];
  if (!card) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy thẻ.' } };
  if (!card.is_active) {
    return { ok: false, error: { code: 'CARD_INACTIVE', message: 'Thẻ đã ngừng dùng, không liên kết thêm khoản mới.' } };
  }
  var blocked = checkMonthEditable_(monthId);
  if (blocked) return blocked;

  var periods = readTable_('card_periods');
  if (periods.some(function (p) { return p.month_id === monthId && p.card_id === cardId; })) {
    return { ok: false, error: { code: 'ALREADY_LINKED', message: 'Thẻ này đã liên kết khoản trong tháng.' } };
  }

  var now = new Date().toISOString();
  var allItems = readTable_('month_items');
  var targetItem = null;

  if (data.create_new_item) {
    var monthItems = allItems.filter(function (it) { return it.month_id === monthId; });
    targetItem = {
      id: Utilities.getUuid(),
      month_id: monthId,
      template_id: '',
      name: card.name,
      amount: null,
      is_paid: false,
      note: '',
      sort_order: monthItems.length + 1,
      card_id: card.id,
      created_at: now,
      updated_at: now,
      version: 1
    };
    appendRows_('month_items', [targetItem]);
  } else {
    targetItem = allItems.filter(function (it) {
      return it.id === data.month_item_id && it.month_id === monthId;
    })[0];
    if (!targetItem) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy khoản để liên kết.' } };
    if (targetItem.card_id) {
      return { ok: false, error: { code: 'ITEM_TAKEN', message: 'Khoản này đã liên kết với một thẻ khác.' } };
    }
    if (findActiveSavingsByTemplate_(targetItem.template_id)) {
      return { ok: false, error: { code: 'SAVINGS_LINKED', message: 'Khoản này đang gắn sổ tiết kiệm, không liên kết thẻ được.' } };
    }
    targetItem.card_id = card.id;
    targetItem.updated_at = now;
    targetItem.version = targetItem.version + 1;
    updateRowByIndex_('month_items', targetItem._rowIndex, targetItem);
  }

  var period = {
    id: Utilities.getUuid(),
    month_id: monthId,
    card_id: card.id,
    month_item_id: targetItem.id,
    mode: 'total',
    manual_total: targetItem.amount,
    created_at: now,
    updated_at: now,
    version: 1
  };
  appendRows_('card_periods', [period]);
  logAudit_('card_link_item', 'card_period', period.id, requestId, { card_id: card.id, item_id: targetItem.id });
  return handleCardPeriodGet_({ month_id: monthId, card_id: card.id });
}

function handleCardPeriodSwitchMode_(data, requestId) {
  var periods = readTable_('card_periods');
  var period = periods.filter(function (p) { return p.id === data.period_id; })[0];
  if (!period) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy kỳ thẻ.' } };
  if (Number(data.version) !== Number(period.version)) {
    return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác.' } };
  }

  var blocked = checkMonthEditable_(period.month_id);
  if (blocked) return blocked;

  // Chuyển chế độ KHÔNG ghi đè dữ liệu: số tổng nhập tay và các dòng chi tiết đều được giữ nguyên,
  // khoản trong tháng chỉ lấy số của chế độ đang bật (không cộng trùng).
  var targetMode = data.mode === 'detail' ? 'detail' : 'total';
  period.mode = targetMode;
  period.updated_at = new Date().toISOString();
  period.version = period.version + 1;
  updateRowByIndex_('card_periods', period._rowIndex, period);

  syncCardPeriodToMonthItem_(period.id);
  logAudit_('card_switch_mode', 'card_period', period.id, requestId, { mode: targetMode });
  return handleCardPeriodGet_({ month_id: period.month_id, card_id: period.card_id });
}

function handleCardPeriodSetTotal_(data, requestId) {
  var amtCheck = validateAmount_(data.manual_total);
  if (!amtCheck.ok) return amtCheck;

  var periods = readTable_('card_periods');
  var period = periods.filter(function (p) { return p.id === data.period_id; })[0];
  if (!period) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy kỳ thẻ.' } };
  if (Number(data.version) !== Number(period.version)) {
    return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác.' } };
  }

  var blocked = checkMonthEditable_(period.month_id);
  if (blocked) return blocked;

  period.mode = 'total';
  period.manual_total = amtCheck.value;
  period.updated_at = new Date().toISOString();
  period.version = period.version + 1;
  updateRowByIndex_('card_periods', period._rowIndex, period);

  syncCardPeriodToMonthItem_(period.id);
  logAudit_('card_set_total', 'card_period', period.id, requestId, { manual_total: period.manual_total });
  return handleCardPeriodGet_({ month_id: period.month_id, card_id: period.card_id });
}

function handleCardTxUpsert_(data, requestId) {
  var amtCheck = validateAmount_(data.amount);
  if (!amtCheck.ok || amtCheck.value === null) {
    return { ok: false, error: { code: 'INVALID_AMOUNT', message: 'Số tiền dòng chi tiết là bắt buộc và >= 0.' } };
  }

  var periods = readTable_('card_periods');
  var period = periods.filter(function (p) { return p.id === data.period_id; })[0];
  if (!period) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy kỳ thẻ.' } };
  var blocked = checkMonthEditable_(period.month_id);
  if (blocked) return blocked;

  var now = new Date().toISOString();
  var txs = readTable_('card_transactions');

  if (data.id) {
    var found = txs.filter(function (t) { return t.id === data.id && t.period_id === period.id; })[0];
    if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy dòng chi tiết.' } };
    if (Number(data.version) !== Number(found.version)) {
      return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác.' } };
    }
    found.amount = amtCheck.value;
    found.description = sanitizeText_(data.description, 150);
    found.tx_date = sanitizeText_(data.tx_date, 10);
    found.note = sanitizeText_(data.note, 250);
    found.updated_at = now;
    found.version = found.version + 1;
    updateRowByIndex_('card_transactions', found._rowIndex, found);
    logAudit_('card_tx_update', 'card_tx', found.id, requestId, { amount: found.amount });
  } else {
    var tx = {
      id: Utilities.getUuid(),
      period_id: period.id,
      amount: amtCheck.value,
      description: sanitizeText_(data.description, 150),
      tx_date: sanitizeText_(data.tx_date, 10),
      note: sanitizeText_(data.note, 250),
      created_at: now,
      updated_at: now,
      version: 1
    };
    appendRows_('card_transactions', [tx]);
    logAudit_('card_tx_create', 'card_tx', tx.id, requestId, { amount: tx.amount });
  }

  syncCardPeriodToMonthItem_(period.id);
  return handleCardPeriodGet_({ month_id: period.month_id, card_id: period.card_id });
}

function handleCardTxDelete_(data, requestId) {
  var txs = readTable_('card_transactions');
  var found = txs.filter(function (t) { return t.id === data.id; })[0];
  if (!found) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy dòng chi tiết.' } };

  var periods = readTable_('card_periods');
  var period = periods.filter(function (p) { return p.id === found.period_id; })[0];
  if (period) {
    var blocked = checkMonthEditable_(period.month_id);
    if (blocked) return blocked;
  }
  deleteRowByIndex_('card_transactions', found._rowIndex);
  logAudit_('card_tx_delete', 'card_tx', found.id, requestId, { amount: found.amount });

  if (period) {
    syncCardPeriodToMonthItem_(period.id);
    return handleCardPeriodGet_({ month_id: period.month_id, card_id: period.card_id });
  }
  return { ok: true, data: {} };
}

// Hủy liên kết thẻ với khoản trong tháng: xóa hết dữ liệu thẻ của tháng đó (số tổng, các dòng chi tiết)
// và đưa khoản về "Chưa nhập", không còn gắn thẻ -> người dùng sửa/xóa khoản tự do.
// Nếu thẻ không còn kỳ nào ở tháng khác thì hết "lịch sử" và có thể xóa hẳn thẻ.
function handleCardUnlinkItem_(data, requestId) {
  var periods = readTable_('card_periods');
  var period = periods.filter(function (p) { return p.id === data.period_id; })[0];
  if (!period) return { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy liên kết thẻ.' } };
  if (Number(data.version) !== Number(period.version)) {
    return { ok: false, error: { code: 'CONFLICT_VERSION', message: 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.' } };
  }
  var blocked = checkMonthEditable_(period.month_id);
  if (blocked) return blocked;

  var txCount = deleteRowsWhere_('card_transactions', function (t) { return t.period_id === period.id; });

  var items = readTable_('month_items');
  var item = items.filter(function (it) { return it.id === period.month_item_id; })[0];
  var oldAmount = item ? item.amount : null;
  if (item) {
    item.card_id = '';
    item.amount = null;
    item.updated_at = new Date().toISOString();
    item.version = item.version + 1;
    updateRowByIndex_('month_items', item._rowIndex, item);
  }

  // Đọc lại để lấy đúng chỉ số dòng (có thể đã thay đổi sau khi xóa dòng chi tiết ở sheet khác — an toàn)
  var fresh = readTable_('card_periods').filter(function (p) { return p.id === period.id; })[0];
  if (fresh) deleteRowByIndex_('card_periods', fresh._rowIndex);

  logAudit_('card_unlink_item', 'card_period', period.id, requestId, {
    card_id: period.card_id, item_id: period.month_item_id, old_amount: oldAmount,
    manual_total: period.manual_total, tx_deleted: txCount
  });
  return handleCardPeriodGet_({ month_id: period.month_id, card_id: period.card_id });
}
