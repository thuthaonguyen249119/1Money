// ===== ĐẦU TƯ =====
// Hai kiểu mục đầu tư:
//  - 'fund'    (quỹ / CCQ): mỗi tháng nhập 1 con số giá trị đầu tháng; app so với tháng trước gần nhất còn dữ liệu để ra %.
//  - 'savings' (sổ tiết kiệm): gắn với KHOẢN MẪU cùng tên. Mỗi tháng, khi khoản chi đó được tick và có số tiền,
//    số tiền được cộng vào sổ (bỏ tick thì trừ lại, sửa số thì điều chỉnh). Số cộng dồn = số dư ban đầu + các tháng.
//    Lịch sử cộng dồn KHÔNG mất khi xóa tháng; chỉ mất khi xóa sổ (chỉ xóa được sau khi tất toán).
// Không có số tổng toàn bộ mục đầu tư.

function handleInvestmentAction(action, data, requestId) {
  switch (action) {
    case 'inv_list': return handleInvList_(data);
    case 'inv_get': return handleInvGet_(data);
    case 'inv_upsert': return handleInvUpsert_(data, requestId);
    case 'inv_set_value': return handleInvSetValue_(data, requestId);
    case 'inv_close': return handleInvClose_(data, requestId);
    case 'inv_delete': return handleInvDelete_(data, requestId);
    default:
      return { ok: false, error: { code: 'UNKNOWN_ACTION', message: 'Action không hợp lệ.' } };
  }
}

function invError_(code, message) {
  return { ok: false, error: { code: code, message: message } };
}

// Sổ tiết kiệm đang theo dõi gắn với khoản mẫu này (null nếu không có)
function findActiveSavingsByTemplate_(templateId, investments) {
  if (!templateId) return null;
  return (investments || readTable_('investments')).filter(function (inv) {
    return inv.kind === 'savings' && inv.status === 'active' && inv.template_id === templateId;
  })[0] || null;
}

// Map template_id -> sổ đang theo dõi (dùng cho month_get, card_period_get)
function activeSavingsByTemplateMap_() {
  var map = {};
  readTable_('investments').forEach(function (inv) {
    if (inv.kind === 'savings' && inv.status === 'active' && inv.template_id) map[inv.template_id] = inv;
  });
  return map;
}

// Tháng đang mở (mới nhất); '' nếu chưa có tháng nào
function latestMonthId_(months) {
  var latest = '';
  (months || readTable_('months')).forEach(function (m) { if (m.year_month > latest) latest = m.year_month; });
  return latest;
}

// Đồng bộ số tiền cộng vào sổ của 1 khoản chi (gọi sau khi tick/bỏ tick/sửa số tiền).
// Khoản đã tick và có số tiền -> ghi đúng số đó cho tháng; ngược lại -> bỏ phần cộng của tháng đó.
function syncSavingsEntry_(item, requestId) {
  var inv = findActiveSavingsByTemplate_(item.template_id);
  if (!inv) return;
  var entries = readTable_('savings_entries');
  var existing = entries.filter(function (e) {
    return e.investment_id === inv.id && e.month_id === item.month_id;
  })[0];
  var shouldAmount = (item.is_paid && item.amount !== null) ? item.amount : null;
  var now = new Date().toISOString();

  if (shouldAmount === null) {
    if (existing) {
      deleteRowByIndex_('savings_entries', existing._rowIndex);
      logAudit_('savings_entry_remove', 'investment', inv.id, requestId, { month_id: item.month_id, amount: existing.amount });
    }
    return;
  }
  if (existing) {
    if (existing.amount === shouldAmount && existing.month_item_id === item.id) return;
    existing.amount = shouldAmount;
    existing.month_item_id = item.id;
    existing.updated_at = now;
    existing.version = existing.version + 1;
    updateRowByIndex_('savings_entries', existing._rowIndex, existing);
  } else {
    appendRows_('savings_entries', [{
      id: Utilities.getUuid(), investment_id: inv.id, month_id: item.month_id, month_item_id: item.id,
      amount: shouldAmount, created_at: now, updated_at: now, version: 1
    }]);
  }
  logAudit_('savings_entry_set', 'investment', inv.id, requestId, { month_id: item.month_id, amount: shouldAmount });
}

// Cộng luôn các khoản đã tick của tháng đang mở khi vừa tạo sổ (số dư ban đầu = tiền trước tháng đang mở)
function backfillOpenMonth_(inv, requestId) {
  var openMonth = latestMonthId_();
  if (!openMonth) return;
  readTable_('month_items').forEach(function (it) {
    if (it.month_id === openMonth && it.template_id === inv.template_id) syncSavingsEntry_(it, requestId);
  });
}

function computeSavingsTotal_(inv, entries) {
  var sum = inv.opening_balance || 0;
  entries.forEach(function (e) { if (e.investment_id === inv.id && e.amount !== null) sum += e.amount; });
  return sum;
}

// Giá trị tháng trước gần nhất (month_id < monthId) của 1 quỹ
function previousFundValue_(fundId, monthId, values) {
  var prev = null;
  values.forEach(function (v) {
    if (v.investment_id === fundId && v.month_id < monthId && v.value !== null && (!prev || v.month_id > prev.month_id)) prev = v;
  });
  return prev;
}

function computePct_(current, previous) {
  if (current === null || current === undefined || previous === null || previous === undefined || previous === 0) return null;
  return Math.round((current - previous) / previous * 10000) / 100; // 2 chữ số thập phân
}

function handleInvList_(data) {
  var months = readTable_('months');
  var monthId = data.month_id ? String(data.month_id) : latestMonthId_(months);
  var monthExists = months.some(function (m) { return m.id === monthId; });
  var locked = monthExists ? isMonthLocked_(monthId, months) : false;

  var investments = readTable_('investments').sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
  var values = readTable_('fund_values');
  var entries = readTable_('savings_entries');
  var templates = readTable_('templates');
  var monthItems = readTable_('month_items').filter(function (it) { return it.month_id === monthId; });

  var funds = [];
  var savings = [];
  investments.forEach(function (inv) {
    var obj = stripMeta_(inv);
    if (inv.kind === 'fund') {
      var cur = values.filter(function (v) { return v.investment_id === inv.id && v.month_id === monthId; })[0];
      var prev = previousFundValue_(inv.id, monthId, values);
      obj.value = cur ? cur.value : null;
      obj.value_note = cur ? cur.note : '';
      obj.prev_value = prev ? prev.value : null;
      obj.prev_month = prev ? prev.month_id : '';
      obj.pct = cur ? computePct_(cur.value, obj.prev_value) : null;
      obj.needs_update = inv.status === 'active' && monthExists && !cur;
      funds.push(obj);
    } else {
      var tpl = templates.filter(function (t) { return t.id === inv.template_id; })[0];
      var entry = entries.filter(function (e) { return e.investment_id === inv.id && e.month_id === monthId; })[0];
      var item = monthItems.filter(function (it) { return it.template_id === inv.template_id; })[0];
      obj.total = computeSavingsTotal_(inv, entries);
      obj.template_name = tpl ? tpl.name : '';
      obj.month_entry = entry ? entry.amount : null;
      obj.month_item = item ? { amount: item.amount, is_paid: item.is_paid } : null;
      savings.push(obj);
    }
  });

  return { ok: true, data: { month_id: monthId, month_exists: monthExists, is_locked: locked, funds: funds, savings: savings } };
}

function handleInvGet_(data) {
  var inv = readTable_('investments').filter(function (r) { return r.id === data.id; })[0];
  if (!inv) return invError_('NOT_FOUND', 'Không tìm thấy mục đầu tư.');
  var obj = stripMeta_(inv);
  var monthIds = {};
  readTable_('months').forEach(function (m) { monthIds[m.id] = true; });

  if (inv.kind === 'fund') {
    var vals = readTable_('fund_values')
      .filter(function (v) { return v.investment_id === inv.id; })
      .sort(function (a, b) { return a.month_id.localeCompare(b.month_id); });
    var history = vals.map(function (v, i) {
      var prev = i > 0 ? vals[i - 1].value : null;
      return { month_id: v.month_id, value: v.value, note: v.note, pct: computePct_(v.value, prev) };
    });
    return { ok: true, data: { investment: obj, history: history.reverse() } };
  }

  var entries = readTable_('savings_entries')
    .filter(function (e) { return e.investment_id === inv.id; })
    .sort(function (a, b) { return b.month_id.localeCompare(a.month_id); });
  var tpl = readTable_('templates').filter(function (t) { return t.id === inv.template_id; })[0];
  obj.total = computeSavingsTotal_(inv, entries);
  obj.template_name = tpl ? tpl.name : '';
  return {
    ok: true,
    data: {
      investment: obj,
      history: entries.map(function (e) {
        return { month_id: e.month_id, amount: e.amount, month_deleted: !monthIds[e.month_id] };
      })
    }
  };
}

function handleInvUpsert_(data, requestId) {
  var nameCheck = validateRequiredName_(data.name, 'Tên');
  if (!nameCheck.ok) return nameCheck;
  var name = nameCheck.value.replace(/\s+/g, ' ');
  var investments = readTable_('investments');
  var key = normalizeName_(name);
  var dup = investments.filter(function (r) { return r.id !== data.id && normalizeName_(r.name) === key; })[0];
  if (dup) return invError_('DUPLICATE_NAME', 'Đã có mục đầu tư "' + dup.name + '".');
  var now = new Date().toISOString();
  var note = sanitizeText_(data.note, 250);

  // ----- Sửa -----
  if (data.id) {
    var found = investments.filter(function (r) { return r.id === data.id; })[0];
    if (!found) return invError_('NOT_FOUND', 'Không tìm thấy mục đầu tư.');
    if (Number(data.version) !== Number(found.version)) {
      return invError_('CONFLICT_VERSION', 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.');
    }
    if (found.status !== 'active') return invError_('INV_CLOSED', 'Mục này đã ngừng theo dõi / tất toán, không sửa được.');

    if (found.kind === 'savings') {
      if (data.opening_balance !== undefined) {
        var ob = validateAmount_(data.opening_balance);
        if (!ob.ok) return ob;
        found.opening_balance = ob.value === null ? 0 : ob.value;
      }
      if (name !== found.name) {
        var renamed = renameTemplateForSavings_(found.template_id, name, null, requestId);
        if (!renamed.ok) return renamed;
      }
    }
    found.name = name;
    found.note = note;
    found.updated_at = now;
    found.version = found.version + 1;
    updateRowByIndex_('investments', found._rowIndex, found);
    logAudit_('inv_update', 'investment', found.id, requestId, { name: name });
    return handleInvGet_({ id: found.id });
  }

  // ----- Tạo mới -----
  var kind = data.kind === 'savings' ? 'savings' : 'fund';
  var maxOrder = 0;
  investments.forEach(function (r) { if ((r.sort_order || 0) > maxOrder) maxOrder = r.sort_order; });
  var inv = {
    id: Utilities.getUuid(), kind: kind, name: name, template_id: '', opening_balance: null,
    status: 'active', note: note, sort_order: maxOrder + 1, closed_at: '',
    created_at: now, updated_at: now, version: 1
  };

  if (kind === 'savings') {
    var ob2 = validateAmount_(data.opening_balance);
    if (!ob2.ok) return ob2;
    inv.opening_balance = ob2.value === null ? 0 : ob2.value;

    // Ghép với khoản mẫu cùng tên; chưa có thì tạo mới và thêm vào tháng đang chọn
    var templates = readTable_('templates');
    var tpl = templates.filter(function (t) { return normalizeName_(t.name) === key; })[0];
    if (tpl) {
      var taken = investments.filter(function (r) { return r.kind === 'savings' && r.template_id === tpl.id && r.status === 'active'; })[0];
      if (taken) return invError_('TEMPLATE_TAKEN', 'Khoản mẫu "' + tpl.name + '" đã gắn với sổ khác.');
      var openMonth = latestMonthId_();
      var cardLinked = readTable_('month_items').some(function (it) {
        return it.month_id === openMonth && it.template_id === tpl.id && it.card_id;
      });
      if (cardLinked) {
        return invError_('CARD_LINKED', 'Khoản "' + tpl.name + '" tháng này đang liên kết thẻ tín dụng. Hãy hủy liên kết thẻ trước.');
      }
      if (!tpl.is_active) {
        tpl.is_active = true;
        tpl.updated_at = now;
        tpl.version = tpl.version + 1;
        updateRowByIndex_('templates', tpl._rowIndex, tpl);
      }
      inv.name = tpl.name; // giữ đúng tên khoản mẫu
    } else {
      var tplOrder = 0;
      templates.forEach(function (t) { if ((t.sort_order || 0) > tplOrder) tplOrder = t.sort_order; });
      tpl = {
        id: Utilities.getUuid(), name: name, sort_order: tplOrder + 1, is_active: true, linked_card_id: '',
        created_at: now, updated_at: now, version: 1
      };
      appendRows_('templates', [tpl]);
      logAudit_('template_create', 'template', tpl.id, requestId, { name: tpl.name, for_savings: true });
      addTemplateToMonth_(tpl, data.month_id || latestMonthId_(), requestId);
    }
    inv.template_id = tpl.id;
  }

  appendRows_('investments', [inv]);
  logAudit_('inv_create', 'investment', inv.id, requestId, { kind: kind, name: inv.name, opening_balance: inv.opening_balance });
  if (kind === 'savings') backfillOpenMonth_(inv, requestId);
  return handleInvGet_({ id: inv.id });
}

// Đổi tên khoản mẫu gắn sổ + các khoản của tháng đang mở (để tên khoản chi luôn = tên sổ).
// exceptInvestmentId: bỏ qua khi kiểm tra trùng tên với mục đầu tư (lúc đổi từ phía khoản mẫu)
function renameTemplateForSavings_(templateId, newName, exceptInvestmentId, requestId) {
  var templates = readTable_('templates');
  var key = normalizeName_(newName);
  var dup = templates.filter(function (t) { return t.id !== templateId && normalizeName_(t.name) === key; })[0];
  if (dup) return invError_('DUPLICATE_NAME', 'Đã có khoản mẫu "' + dup.name + '".');
  var tpl = templates.filter(function (t) { return t.id === templateId; })[0];
  var now = new Date().toISOString();
  if (tpl && tpl.name !== newName) {
    tpl.name = newName;
    tpl.updated_at = now;
    tpl.version = tpl.version + 1;
    updateRowByIndex_('templates', tpl._rowIndex, tpl);
  }
  renameOpenMonthItems_(templateId, newName);
  logAudit_('savings_rename', 'template', templateId, requestId, { name: newName });
  return { ok: true };
}

function renameOpenMonthItems_(templateId, newName) {
  var openMonth = latestMonthId_();
  var now = new Date().toISOString();
  readTable_('month_items').forEach(function (it) {
    if (it.month_id === openMonth && it.template_id === templateId && it.name !== newName) {
      it.name = newName;
      it.updated_at = now;
      it.version = it.version + 1;
      updateRowByIndex_('month_items', it._rowIndex, it);
    }
  });
}

// Gọi từ handleTemplateUpsert_ khi đổi tên khoản mẫu: đổi tên sổ gắn kèm (nếu có).
// Trả về lỗi nếu tên mới trùng một mục đầu tư khác.
function syncSavingsNameFromTemplate_(templateId, newName, requestId) {
  var investments = readTable_('investments');
  var inv = investments.filter(function (r) { return r.kind === 'savings' && r.status === 'active' && r.template_id === templateId; })[0];
  if (!inv) return { ok: true, linked: false };
  var key = normalizeName_(newName);
  var dup = investments.filter(function (r) { return r.id !== inv.id && normalizeName_(r.name) === key; })[0];
  if (dup) return invError_('DUPLICATE_NAME', 'Đã có mục đầu tư "' + dup.name + '".');
  inv.name = newName;
  inv.updated_at = new Date().toISOString();
  inv.version = inv.version + 1;
  updateRowByIndex_('investments', inv._rowIndex, inv);
  logAudit_('inv_rename_from_template', 'investment', inv.id, requestId, { name: newName });
  return { ok: true, linked: true };
}

function handleInvSetValue_(data, requestId) {
  var inv = readTable_('investments').filter(function (r) { return r.id === data.investment_id; })[0];
  if (!inv) return invError_('NOT_FOUND', 'Không tìm thấy quỹ.');
  if (inv.kind !== 'fund') return invError_('INVALID_INPUT', 'Chỉ quỹ mới nhập giá trị hằng tháng.');
  if (inv.status !== 'active') return invError_('INV_CLOSED', 'Quỹ đã ngừng theo dõi.');
  var monthCheck = validateYearMonth_(data.month_id);
  if (!monthCheck.ok) return monthCheck;
  var blocked = checkMonthEditable_(monthCheck.value);
  if (blocked) return blocked;
  var amt = validateAmount_(data.value);
  if (!amt.ok) return amt;

  var values = readTable_('fund_values');
  var existing = values.filter(function (v) { return v.investment_id === inv.id && v.month_id === monthCheck.value; })[0];
  var now = new Date().toISOString();
  if (amt.value === null) {
    if (existing) deleteRowByIndex_('fund_values', existing._rowIndex);
  } else if (existing) {
    existing.value = amt.value;
    existing.note = sanitizeText_(data.note, 250);
    existing.updated_at = now;
    existing.version = existing.version + 1;
    updateRowByIndex_('fund_values', existing._rowIndex, existing);
  } else {
    appendRows_('fund_values', [{
      id: Utilities.getUuid(), investment_id: inv.id, month_id: monthCheck.value, value: amt.value,
      note: sanitizeText_(data.note, 250), created_at: now, updated_at: now, version: 1
    }]);
  }
  logAudit_('fund_set_value', 'investment', inv.id, requestId, { month_id: monthCheck.value, value: amt.value });
  return handleInvList_({ month_id: monthCheck.value });
}

// Tất toán sổ / ngừng theo dõi quỹ. Sổ: tự ẩn khoản mẫu gắn kèm (tháng sau không còn dòng đó).
function handleInvClose_(data, requestId) {
  var inv = readTable_('investments').filter(function (r) { return r.id === data.id; })[0];
  if (!inv) return invError_('NOT_FOUND', 'Không tìm thấy mục đầu tư.');
  if (Number(data.version) !== Number(inv.version)) {
    return invError_('CONFLICT_VERSION', 'Dữ liệu đã thay đổi ở thiết bị khác, vui lòng tải lại.');
  }
  if (inv.status !== 'active') return invError_('INV_CLOSED', 'Mục này đã ngừng theo dõi / tất toán rồi.');
  var now = new Date().toISOString();
  var finalTotal = inv.kind === 'savings' ? computeSavingsTotal_(inv, readTable_('savings_entries')) : null;

  inv.status = 'closed';
  inv.closed_at = now;
  inv.updated_at = now;
  inv.version = inv.version + 1;
  updateRowByIndex_('investments', inv._rowIndex, inv);

  if (inv.kind === 'savings' && inv.template_id) {
    var tpl = readTable_('templates').filter(function (t) { return t.id === inv.template_id; })[0];
    if (tpl && tpl.is_active) {
      tpl.is_active = false;
      tpl.updated_at = now;
      tpl.version = tpl.version + 1;
      updateRowByIndex_('templates', tpl._rowIndex, tpl);
    }
  }
  logAudit_('inv_close', 'investment', inv.id, requestId, { kind: inv.kind, final_total: finalTotal });
  return handleInvGet_({ id: inv.id });
}

// Xóa hẳn: chỉ sau khi tất toán / ngừng theo dõi. Xóa luôn lịch sử. Khoản mẫu (đã ẩn) được giữ.
function handleInvDelete_(data, requestId) {
  var inv = readTable_('investments').filter(function (r) { return r.id === data.id; })[0];
  if (!inv) return invError_('NOT_FOUND', 'Không tìm thấy mục đầu tư.');
  if (inv.status === 'active') {
    return invError_('INV_ACTIVE', inv.kind === 'savings'
      ? 'Phải tất toán sổ trước khi xóa.' : 'Phải ngừng theo dõi quỹ trước khi xóa.');
  }
  if (data.confirm !== inv.id) return invError_('CONFIRM_REQUIRED', 'Thiếu xác nhận xóa.');
  var counts = {
    savings_entries: deleteRowsWhere_('savings_entries', function (e) { return e.investment_id === inv.id; }),
    fund_values: deleteRowsWhere_('fund_values', function (v) { return v.investment_id === inv.id; })
  };
  var fresh = readTable_('investments').filter(function (r) { return r.id === inv.id; })[0];
  if (fresh) deleteRowByIndex_('investments', fresh._rowIndex);
  logAudit_('inv_delete', 'investment', inv.id, requestId, counts);
  return handleInvList_({});
}
