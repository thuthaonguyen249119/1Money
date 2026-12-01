var SCHEMA = {
  templates: ['id', 'name', 'sort_order', 'is_active', 'linked_card_id', 'created_at', 'updated_at', 'version'],
  months: ['id', 'year_month', 'note', 'created_at', 'updated_at', 'version'],
  month_items: ['id', 'month_id', 'template_id', 'name', 'amount', 'is_paid', 'note', 'sort_order', 'card_id', 'created_at', 'updated_at', 'version'],
  // is_carry_over: dòng "Số dư tháng trước" tự tạo khi tạo tháng mới (thêm cột cuối, tương thích dữ liệu cũ)
  month_incomes: ['id', 'month_id', 'name', 'amount', 'sort_order', 'created_at', 'updated_at', 'version', 'is_carry_over'],
  cards: ['id', 'name', 'statement_day', 'due_day', 'note', 'is_active', 'created_at', 'updated_at', 'version'],
  card_periods: ['id', 'month_id', 'card_id', 'month_item_id', 'mode', 'manual_total', 'created_at', 'updated_at', 'version'],
  card_transactions: ['id', 'period_id', 'amount', 'description', 'tx_date', 'note', 'created_at', 'updated_at', 'version'],
  audit_logs: ['id', 'timestamp', 'action', 'entity_type', 'entity_id', 'request_id', 'summary_json'],
  // Đầu tư. kind: 'fund' (quỹ, nhập giá trị đầu tháng) | 'savings' (sổ tiết kiệm, cộng dồn từ khoản chi cùng tên)
  // status: 'active' | 'closed' (đã ngừng theo dõi / tất toán)
  investments: ['id', 'kind', 'name', 'template_id', 'opening_balance', 'status', 'note', 'sort_order', 'closed_at', 'created_at', 'updated_at', 'version'],
  // Giá trị đầu tháng của quỹ — xóa theo tháng khi xóa tháng
  fund_values: ['id', 'investment_id', 'month_id', 'value', 'note', 'created_at', 'updated_at', 'version'],
  // Số tiền cộng vào sổ mỗi tháng — KHÔNG xóa khi xóa tháng (chỉ xóa khi xóa sổ)
  savings_entries: ['id', 'investment_id', 'month_id', 'month_item_id', 'amount', 'created_at', 'updated_at', 'version']
};

function getSpreadsheet_() {
  var sheetId = (PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || '').trim();
  if (!sheetId) {
    throw new Error('MISSING_SPREADSHEET_ID');
  }
  return SpreadsheetApp.openById(sheetId);
}

function setupDatabaseOnce() {
  var ss = getSpreadsheet_();
  var names = Object.keys(SCHEMA);
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
    }
    if (sheet.getLastRow() === 0) {
      var headers = SCHEMA[name];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
  }
  migrateHeaders_();

  var existing = readTable_('templates');
  if (existing.length === 0) {
    var samples = ['Nhà', 'SOS', 'Thẻ HSBC', 'Thẻ VIB', 'Thẻ SC', 'TK riêng', 'TK chung', 'TK du lịch chung'];
    var now = new Date().toISOString();
    var rows = [];
    for (var j = 0; j < samples.length; j++) {
      rows.push({
        id: Utilities.getUuid(),
        name: samples[j],
        sort_order: j + 1,
        is_active: true,
        linked_card_id: '',
        created_at: now,
        updated_at: now,
        version: 1
      });
    }
    appendRows_('templates', rows);
  }
  return 'Khởi tạo database thành công!';
}

// Ghi lại dòng tiêu đề theo SCHEMA hiện tại (an toàn: chỉ bổ sung cột mới ở cuối, không đổi vị trí cột cũ)
function migrateHeaders_() {
  var ss = getSpreadsheet_();
  var names = Object.keys(SCHEMA);
  for (var i = 0; i < names.length; i++) {
    var sheet = ss.getSheetByName(names[i]);
    if (!sheet || sheet.getLastRow() === 0) continue;
    var headers = SCHEMA[names[i]];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
}

function readTable_(tableName) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(tableName);
  if (!sheet || sheet.getLastRow() <= 1) return [];

  var tz = Session.getScriptTimeZone();
  var headers = SCHEMA[tableName];
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
  var result = [];

  for (var r = 0; r < values.length; r++) {
    var rowObj = { _rowIndex: r + 2 };
    for (var c = 0; c < headers.length; c++) {
      var key = headers[c];
      var cell = values[r][c];
      if (key === 'amount' || key === 'manual_total' || key === 'value' || key === 'opening_balance') {
        rowObj[key] = (cell === '' || cell === null || cell === undefined) ? null : Number(cell);
      } else if (key === 'is_active' || key === 'is_paid' || key === 'is_carry_over') {
        rowObj[key] = (cell === true || cell === 'TRUE' || cell === 'true');
      } else if (key === 'sort_order' || key === 'version' || key === 'statement_day' || key === 'due_day') {
        rowObj[key] = (cell === '' || cell === null) ? null : Number(cell);
      } else if (cell instanceof Date) {
        if (key === 'year_month' || key === 'month_id' || (tableName === 'months' && key === 'id')) {
          rowObj[key] = Utilities.formatDate(cell, tz, 'yyyy-MM');
        } else if (key === 'tx_date') {
          rowObj[key] = Utilities.formatDate(cell, tz, 'yyyy-MM-dd');
        } else {
          rowObj[key] = cell.toISOString();
        }
      } else {
        rowObj[key] = (cell === null || cell === undefined) ? '' : String(cell);
      }
    }
    result.push(rowObj);
  }
  return result;
}

function toSheetRow_(tableName, obj) {
  var headers = SCHEMA[tableName];
  var row = [];
  for (var c = 0; c < headers.length; c++) {
    var key = headers[c];
    var val = obj[key];
    if (val === null || val === undefined || val === '') {
      row.push('');
    } else if (key === 'id' || key === 'year_month' || key === 'month_id' || key === 'tx_date') {
      row.push("'" + String(val));
    } else if (typeof val === 'string') {
      row.push(safeSheetText_(val));
    } else {
      row.push(val);
    }
  }
  return row;
}

function appendRows_(tableName, objs) {
  if (!objs || objs.length === 0) return;
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(tableName);
  var headers = SCHEMA[tableName];
  var rows = objs.map(function (o) { return toSheetRow_(tableName, o); });
  var startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
}

function updateRowByIndex_(tableName, rowIndex, obj) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(tableName);
  var headers = SCHEMA[tableName];
  sheet.getRange(rowIndex, 1, 1, headers.length).setValues([toSheetRow_(tableName, obj)]);
}

function deleteRowByIndex_(tableName, rowIndex) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(tableName);
  sheet.deleteRow(rowIndex);
}

// Xóa mọi dòng thỏa điều kiện; xóa từ dưới lên để chỉ số dòng không bị lệch. Trả về số dòng đã xóa.
function deleteRowsWhere_(tableName, predicate) {
  var rows = readTable_(tableName).filter(predicate);
  if (rows.length === 0) return 0;
  var sheet = getSpreadsheet_().getSheetByName(tableName);
  rows.sort(function (a, b) { return b._rowIndex - a._rowIndex; });
  for (var i = 0; i < rows.length; i++) {
    sheet.deleteRow(rows[i]._rowIndex);
  }
  return rows.length;
}

function logAudit_(action, entityType, entityId, requestId, summaryObj) {
  appendRows_('audit_logs', [{
    id: Utilities.getUuid(),
    timestamp: new Date().toISOString(),
    action: action,
    entity_type: entityType,
    entity_id: entityId,
    request_id: requestId || '',
    summary_json: JSON.stringify(summaryObj || {})
  }]);
}