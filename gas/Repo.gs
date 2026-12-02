// Đọc/ghi Google Sheets theo vùng. Kiểu cột: s = chuỗi, n = số (rỗng = null), b = boolean
var SCHEMA = {
  months: { id: 's', status: 's', new_income: 'n', note: 's', ccq_value: 'n', card_paid: 'b', ccq_paid: 'b', version: 'n' },
  templates: { id: 's', name: 's', is_selected: 'b', is_fixed: 'b', template_amount: 'n', sort_order: 'n', version: 'n' },
  expenses: { id: 's', month: 's', template_id: 's', name: 's', type: 's', amount: 'n', is_paid: 'b', sort_order: 'n', version: 'n' },
  cards: { id: 's', name: 's', note_limit: 's', is_active: 'b', version: 'n' },
  card_tx: { id: 's', date: 's', card_id: 's', description: 's', amount: 'n', version: 'n' },
  inv_cats: { id: 's', name: 's', version: 'n' },
  inv_items: { id: 's', cat_id: 's', name: 's', version: 'n' },
  inv_dep: { id: 's', item_id: 's', date: 's', description: 's', amount: 'n', version: 'n' },
  // Trạng thái "đã trả" của các dòng liên kết (thẻ, đầu tư) theo từng tháng
  links: { id: 's', month: 's', ref_id: 's', is_paid: 'b', version: 'n' }
};
// Cột ccq_value, card_paid, ccq_paid trong months không còn dùng; giữ lại để không lệch cột dữ liệu cũ
var DB_VERSION = '3';

// Bộ nhớ đệm trong 1 lần chạy: mỗi sheet chỉ đọc lại sau khi bị ghi
var SS_ = null, CACHE_ = {};
function resetCache_() { SS_ = null; CACHE_ = {}; }

function getSpreadsheet_() {
  if (SS_) return SS_;
  var id = (PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || '').trim();
  if (!id) throw new Error('MISSING_SPREADSHEET_ID');
  SS_ = SpreadsheetApp.openById(id);
  return SS_;
}

function assertDbReady_() {
  if (PropertiesService.getScriptProperties().getProperty('DB_VERSION') !== DB_VERSION) throw new Error('DB_NOT_READY');
}

function readTable_(name) {
  if (!CACHE_[name]) CACHE_[name] = readSheet_(name, SCHEMA[name]);
  return CACHE_[name];
}

function readSheet_(name, schema) {
  var sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error('DB_NOT_READY');
  if (sheet.getLastRow() <= 1) return [];
  var cols = Object.keys(schema);
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, cols.length).getValues().map(function (values, i) {
    var row = { _row: i + 2 };
    cols.forEach(function (key, c) {
      var v = values[c], type = schema[key];
      if (type === 'n') row[key] = (v === '' || v === null) ? null : Number(v);
      else if (type === 'b') row[key] = v === true || v === 'TRUE';
      else row[key] = v === null || v === undefined ? '' : String(v);
    });
    return row;
  });
}

function loadDb_() {
  var db = {};
  Object.keys(SCHEMA).forEach(function (name) { db[name] = readTable_(name); });
  return db;
}

// Mọi chuỗi đều có dấu ' phía trước: Sheets không tự đổi thành ngày/số và không chạy công thức
function toRow_(name, obj) {
  return Object.keys(SCHEMA[name]).map(function (key) {
    var v = obj[key];
    if (v === null || v === undefined || v === '') return '';
    return SCHEMA[name][key] === 's' ? "'" + String(v) : v;
  });
}

function insert_(name, objs) {
  if (!objs.length) return;
  var sheet = getSpreadsheet_().getSheetByName(name);
  delete CACHE_[name];
  var rows = objs.map(function (o) { return toRow_(name, o); });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
}

function update_(name, obj) {
  obj.version = (obj.version || 0) + 1;
  write_(name, obj);
}

// Ghi đè 1 dòng, không đổi version
function write_(name, obj) {
  delete CACHE_[name];
  var row = toRow_(name, obj);
  getSpreadsheet_().getSheetByName(name).getRange(obj._row, 1, 1, row.length).setValues([row]);
}

// Xóa từ dưới lên để chỉ số dòng không bị lệch
function remove_(name, objs) {
  if (!objs.length) return;
  delete CACHE_[name];
  var sheet = getSpreadsheet_().getSheetByName(name);
  objs.slice().sort(function (a, b) { return b._row - a._row; }).forEach(function (o) { sheet.deleteRow(o._row); });
}
